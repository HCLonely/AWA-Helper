import * as fs from 'fs';
import { join } from 'path';
import dayjs from 'dayjs';
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { Logger, push, random, safeErrorMessage, sleep, time } from '../../tools';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';
import { gameVaultResetFile } from '../../tools/config/AchievementTargets';
import { getRunConfiguration, hasRunConfiguration } from '../../tools/config/RunConfiguration';
import type { TaskOutcome } from '../TaskOutcome';
import { achievementCatalog } from './catalog';
import { saveProgress } from './saveProgress';

const target = 'https://na.alienwarearena.com/marketplace/game-vault';
const visitsPerDay = 30;
const dayLimit = 4;
const today = () => dayjs().format('YYYY-MM-DD');

interface GameVaultProgress {
  date: string;
  visits: number;
  nextVisitAt: number;
  completedDays: number;
}

const initialProgress = (): GameVaultProgress => ({
  date: today(),
  visits: 0,
  nextVisitAt: 0,
  completedDays: 0
});

/** 只累计完成整轮访问的日期。跨天清空当天次数，保留上一次心跳后的等待时间。 */
const loadProgress = (file: string, pendingReset?: string): GameVaultProgress => {
  const date = today();
  if (pendingReset && fs.existsSync(pendingReset)) {
    const progress = initialProgress();
    atomicWriteFileSync(file, JSON.stringify(progress));
    fs.unlinkSync(pendingReset);
    return progress;
  }
  if (!fs.existsSync(file)) {
    return initialProgress();
  }
  const saved: GameVaultProgress = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!saved || typeof saved.date !== 'string' ||
    !Number.isInteger(saved.visits) || saved.visits < 0 || saved.visits > visitsPerDay ||
    !Number.isSafeInteger(saved.nextVisitAt) || saved.nextVisitAt < 0 ||
    !Number.isInteger(saved.completedDays) || saved.completedDays < 0 || saved.completedDays > dayLimit) {
    throw new Error('Invalid Game-Vault progress');
  }
  // 兼容此前自动关闭时只清零累计天数的记录。
  if (saved.completedDays === 0 && saved.visits === visitsPerDay) {
    return initialProgress();
  }
  if (saved.date !== date) {
    saved.date = date;
    saved.visits = 0;
  }
  return saved;
};

export const enterGameVault = async (awa: AWAApiClient, directory: string, disable: () => void, signal?: AbortSignal): Promise<TaskOutcome> => {
  const name = achievementCatalog.enterGameVault;
  try {
    const {
      userId, username
    } = awa.context;
    if (!userId || !/^\d+$/.test(userId)) {
      throw new Error('AWA user ID is not initialized');
    }
    const file = join(directory, `game-vault-${userId}.json`);
    const pendingReset = hasRunConfiguration() ? gameVaultResetFile(getRunConfiguration().path) : undefined;
    const progress = loadProgress(file, pendingReset);
    if (progress.completedDays < dayLimit && progress.visits === visitsPerDay) {
      return {
        status: 'skipped'
      };
    }
    while (progress.completedDays < dayLimit && progress.visits < visitsPerDay) {
      const remaining = (progress.nextVisitAt - Date.now()) / 1000;
      if ((remaining > 0 && !await sleep(remaining, signal)) || signal?.aborted) {
        return {
          status: 'cancelled'
        };
      }
      if (today() !== progress.date) {
        return {
          status: 'partial'
        };
      }
      await awa.content.openPage(target);
      signal?.throwIfAborted();
      const track = await awa.quests.sendTimeOnSite(target, true);
      progress.nextVisitAt = Date.now() + (random(60, 180) * 1000);
      if (!track.ok) {
        // 拒绝的心跳不计入次数，但同日重新启动仍需遵守访问间隔。
        await saveProgress(file, progress);
        throw new Error(`Game-Vault heartbeat: ${track.state}`);
      }
      progress.visits++;
      if (progress.visits === visitsPerDay) {
        progress.completedDays++;
      }
      await saveProgress(file, progress);
      new Logger(`${time()}${__('achievementGameVaultVisit', String(progress.visits), String(visitsPerDay))}`);
    }
    if (progress.completedDays < dayLimit) {
      return {
        status: 'completed'
      };
    }

    // 第四轮已经落盘。复查或写配置失败时，下次只重试确认结果，不再多访问一天。
    signal?.throwIfAborted();
    const achievements = await awa.achievement.getAll();
    signal?.throwIfAborted();
    const matches = achievements.filter((item) => item.description === name);
    if (!matches.length) {
      throw new Error(`Unable to verify ${name}`);
    }
    if (matches.some((item) => item.completed)) {
      return {
        status: 'completed'
      };
    }
    if (pendingReset && fs.existsSync(pendingReset)) {
      // 本轮运行期间用户已重新开启，不能再关闭新一轮的开关。
      return {
        status: 'skipped'
      };
    }
    disable();
    // 直接编辑配置重新开启时，也允许当天立即开始新一轮。
    await saveProgress(file, initialProgress());
    const message = __('achievementGameVaultDisabled', name);
    new Logger(`${time()}${message}`);
    await push(`👤${__('pushUser')}: ${username || userId}\n\n⚠️${message}`);
    return {
      status: 'partial',
      message
    };
  } catch (error) {
    if (signal?.aborted) {
      return {
        status: 'cancelled'
      };
    }
    const message = safeErrorMessage(error);
    new Logger(`${time()}${name}: ${message}`);
    return {
      status: 'failed',
      message
    };
  }
};
