/**
 * @file src/core/DailyQuest/tasks/BattlePassTask.ts
 * @description 领取当前 AWA Battle Pass 中所有可领取奖励并验证最终状态。
 */
import type { TaskOutcome } from '../../TaskOutcome';
/* global __ */
import chalk from 'chalk';
import { Logger, time } from '../../../tools';
import type { BattlePassReward, BattlePassSnapshot } from '../../../client/AWA/types';
import type { BattlePassRunState } from '../DailyQuestState';
import { DailyQuestRuntime } from '../DailyQuestRuntime';

export class BattlePassTask {
  /**
   * 读取当前 Battle Pass 状态，必要时先加入，以便后续任务累计进度。
   * @param runtime - 当前 DailyQuest 运行时。
   * @param signal - 任务取消信号。
   * @returns 页面存在且读取成功时返回 true。
   */
  static async inspect(runtime: DailyQuestRuntime, signal?: AbortSignal): Promise<boolean> {
    const url = runtime.state.battlePassUrl;
    if (!url || signal?.aborted) {
      return false;
    }
    const logger = new Logger(`${time()}${__('battlePassChecking')}`, false);
    try {
      const snapshot = await BattlePassTask.loadAndJoin(runtime, url, signal);
      BattlePassTask.applySnapshot(runtime, snapshot);
      logger.log(snapshot.status === 'unknown' ? chalk.yellow(__('battlePassUnknown')) : chalk.green(__('logStatusOk')));
      return true;
    } catch (error) {
      logger.log(chalk.red(__('logStatusError')));
      new Logger(error);
      BattlePassTask.markReadError(runtime);
      return false;
    }
  }

  /**
   * 执行 Battle Pass 奖励领取。
   * @param runtime - 当前 DailyQuest 运行时。
   * @param signal - 任务取消信号。
   * @returns 是否顺利完成本次检查；单个奖励失败不会中止其他领取。
   */
  static async run(runtime: DailyQuestRuntime, signal?: AbortSignal): Promise<boolean> {
    const url = runtime.state.battlePassUrl;
    if (!url || signal?.aborted) {
      return true;
    }
    const logger = new Logger(`${time()}${__('battlePassChecking')}`, false);
    try {
      const snapshot = await BattlePassTask.loadAndJoin(runtime, url, signal);
      const battlePass = BattlePassTask.applySnapshot(runtime, snapshot);
      if (snapshot.status !== 'active' && snapshot.status !== 'completed') {
        logger.log(snapshot.status === 'unknown' ? chalk.yellow(__('battlePassUnknown')) : chalk.green(__('logStatusOk')));
        return true;
      }

      const currentUrl = runtime.state.battlePassUrl;
      if (!currentUrl) {
        return false;
      }

      const claimedIds = new Set(battlePass.claimed.map((reward) => reward.milestoneId));
      const claimable = snapshot.rewards
        .filter((reward) => reward.state === 'unlockable' && !!reward.claim && !claimedIds.has(reward.milestoneId))
        .sort((left, right) => left.index - right.index);
      const attempted = new Set<number>();
      for (const reward of claimable) {
        if (signal?.aborted) {
          return false;
        }
        if (attempted.has(reward.milestoneId)) {
          continue;
        }
        attempted.add(reward.milestoneId);
        const result = await runtime.awa.battlePass.claim(currentUrl, reward);
        // 接口返回成功仍须页面确认。若此时中断，后续复查也能补齐已领取的明细。
        BattlePassTask.recordAttempt(battlePass, reward, result.ok ? 'verification-failed' : result.reason);
      }

      if (signal?.aborted) {
        return false;
      }
      if (claimable.length > 0) {
        const refreshed = await runtime.awa.battlePass.getPage(currentUrl);
        BattlePassTask.applySnapshot(runtime, refreshed);
      }
      logger.log(battlePass.failed.length > 0 ? chalk.yellow(__('battlePassPartial')) : chalk.green(__('logStatusOk')));
      return true;
    } catch (error) {
      logger.log(chalk.red(__('logStatusError')));
      new Logger(error);
      BattlePassTask.markReadError(runtime);
      return false;
    }
  }

  static async runDetailed(runtime: DailyQuestRuntime, signal?: AbortSignal): Promise<TaskOutcome> {
    const ok = await BattlePassTask.run(runtime, signal);
    if (signal?.aborted) {
      return {
        status: 'cancelled'
      };
    }
    if (!runtime.state.battlePassUrl) {
      return {
        status: 'skipped'
      };
    }
    if (!ok || runtime.state.battlePass?.status === 'unknown') {
      return {
        status: 'failed'
      };
    }
    if (runtime.state.battlePass?.failed.length) {
      return {
        status: 'partial',
        message: __('battlePassPartial')
      };
    }
    return {
      status: 'completed'
    };
  }

  private static async loadAndJoin(runtime: DailyQuestRuntime, url: string, signal?: AbortSignal): Promise<BattlePassSnapshot> {
    let snapshot = await runtime.awa.battlePass.getPage(url);
    if (snapshot.redirectedToControlCenter) {
      runtime.state.invalidateBattlePassUrl(url);
      await runtime.discoverBattlePass(signal);
      const fallbackUrl = runtime.state.battlePassUrl;
      if (signal?.aborted) {
        throw new Error('Battle Pass cancelled');
      }
      // 仅尝试一次备用入口；个性化页面也可能仍保留上一期链接。
      if (fallbackUrl) {
        url = fallbackUrl;
        snapshot = await runtime.awa.battlePass.getPage(url);
        if (snapshot.redirectedToControlCenter) {
          runtime.state.invalidateBattlePassUrl(url);
        }
      }
    }
    if (snapshot.status !== 'not-joined') {
      return snapshot;
    }
    BattlePassTask.applySnapshot(runtime, snapshot);
    if (signal?.aborted) {
      throw new Error('Battle Pass cancelled');
    }
    const logger = new Logger(`${time()}${__('battlePassJoining')}`, false);
    try {
      if (!snapshot.join) {
        throw new Error(__('battlePassJoinFailed'));
      }
      const refreshed = await runtime.awa.battlePass.join(url, snapshot.join);
      if (signal?.aborted) {
        throw new Error('Battle Pass cancelled');
      }
      BattlePassTask.applySnapshot(runtime, refreshed);
      if (refreshed.status !== 'active' && refreshed.status !== 'completed') {
        throw new Error(__('battlePassJoinFailed'));
      }
      logger.log(chalk.green(__('logStatusOk')));
      return refreshed;
    } catch (error) {
      logger.log(chalk.red(__('logStatusError')));
      throw error;
    }
  }

  private static stateForPass(runtime: DailyQuestRuntime): BattlePassRunState {
    const {
      battlePass, battlePassUrl
    } = runtime.state;
    if (battlePass && (!battlePassUrl || !battlePass.passUrl || battlePass.passUrl === battlePassUrl)) {
      battlePass.passUrl ??= battlePassUrl;
      return battlePass;
    }
    runtime.state.battlePass = {
      passUrl: battlePassUrl,
      status: 'unknown',
      claimedCount: 0,
      rewardTotal: 0,
      claimed: [],
      failed: []
    };
    return runtime.state.battlePass;
  }

  private static markReadError(runtime: DailyQuestRuntime): void {
    const state = BattlePassTask.stateForPass(runtime);
    if (state.status !== 'not-joined') {
      state.status = 'unknown';
    }
  }

  private static recordAttempt(state: BattlePassRunState, reward: BattlePassReward, reason: string): void {
    const {
      name, milestoneId
    } = reward;
    state.failed = state.failed.filter((entry) => entry.milestoneId !== milestoneId);
    state.failed.push({
      name,
      milestoneId,
      reason
    });
  }

  private static applySnapshot(runtime: DailyQuestRuntime, snapshot: BattlePassSnapshot): BattlePassRunState {
    const state = BattlePassTask.stateForPass(runtime);
    state.status = snapshot.status;
    state.claimedCount = Math.max(state.claimedCount, snapshot.claimedCount);
    state.rewardTotal = snapshot.rewardTotal || state.rewardTotal;
    // 只核对本轮尝试过的里程碑，不将往日已领的奖励计入本次推送。
    const confirmed = new Set(snapshot.rewards.filter((reward) => reward.state === 'claimed').map((reward) => reward.milestoneId));
    state.failed = state.failed.filter((entry) => {
      if (!confirmed.has(entry.milestoneId)) {
        return true;
      }
      state.claimed.push({
        name: entry.name,
        milestoneId: entry.milestoneId
      });
      return false;
    });
    return state;
  }
}
