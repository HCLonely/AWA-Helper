/**
 * @file src/core/Achievement/AchievementService.ts
 * @description 编排头像、边框、新闻、视频、Game-Vault 和 Twitch 等成就任务，并持久化成就操作历史。
 */
import { trackRunStep } from '../Manager/RunHistory';
import type { TaskOutcome } from '../TaskOutcome';
import { trackingExpiry } from '../DailyQuest/tasks/TwitchQuestTask';
import { ensureTwitchAuthorization } from '../TwitchAuthorization';

/* global __, proxy */
import { Achievement, ActionHistory, Id, userAvatarInfo } from '../../types/achievement';
import { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { sleep, Logger, time } from '../../tools';
import { TwitchClient } from '../../client/Twitch/TwitchClient';
import type { TwitchChannelTrackingInfo } from '../../client/Twitch/types';
import chalk from 'chalk';
import * as fs from 'fs';
import { dirname } from 'path';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';
import { readNewsArticles } from './readNewsArticles';
import { watchVideos } from './watchVideos';
import { enterGameVault } from './enterGameVault';
import { achievementCatalog, achievementTabs, defaultAchievementTargets, type AchievementTarget } from './catalog';

type AchievementName = typeof achievementCatalog[AchievementTarget];

export class AchievementService {
  awa: AWAApiClient;
  twitch!: TwitchClient | null;
  twitchCookie?: string;
  private readonly proxy?: proxy;
  availableAchievements: AchievementName[];
  Achievements!: Array<Achievement>;
  private visibleTabs?: ReadonlySet<string>;
  private readonly disableTarget: (key: AchievementTarget) => void;
  achievement2action: Record<AchievementName, (signal?: AbortSignal) => Promise<TaskOutcome>> = {
    [achievementCatalog.border25]: (signal) => this.border25(signal),
    [achievementCatalog.borderWeekly]: (signal) => this.onceADayForAWeek('border', signal),
    [achievementCatalog.borderMonthly]: (signal) => this.onceAMonthForAYear('border', signal),
    [achievementCatalog.avatarWeekly]: (signal) => this.onceADayForAWeek('avatar', signal),
    [achievementCatalog.avatarMonthly]: (signal) => this.onceAMonthForAYear('avatar', signal),
    [achievementCatalog.twitchHive]: () => this.addWatchTwitch('hive'),
    [achievementCatalog.twitchNexus]: () => this.addWatchTwitch('nexus'),
    [achievementCatalog.readNews]: (signal) => readNewsArticles(this.awa, dirname(this.actionHistoryPath), signal),
    [achievementCatalog.watchVideos]: (signal) => watchVideos(this.awa, dirname(this.actionHistoryPath), signal),
    [achievementCatalog.enterGameVault]: (signal) => enterGameVault(this.awa, dirname(this.actionHistoryPath), () => this.disableTarget('enterGameVault'), signal)
  };
  incompletedAchievements: AchievementName[] = [];
  userAvatarInfo: userAvatarInfo | null = null;
  actionHistoryPath: string = 'data/achievement/action-history.json';
  watchTwitchStatus: {
    running: boolean,
    type: Set<'hive' | 'nexus'>
  } = {
      running: false,
      type: new Set()
    };

  /**
   * 初始化 AchievementService 实例。
   * @param options - 当前会话与启用的成就。省略 targets 时只执行边框和头像的每周、每月成就。
   */
  constructor({
    awaCookie, proxy, awaHost, twitchCookie, userAgent, logRequests, targets = defaultAchievementTargets, onDisableTarget
  }: {
    targets?: readonly AchievementTarget[];
    onDisableTarget?: (key: AchievementTarget) => void;
    awaCookie: string;
    proxy?: proxy;
    awaHost: string;
    twitchCookie?: string;
    userAgent?: string;
    logRequests?: boolean
  }) {
    this.proxy = proxy;
    // 按操作定义顺序匹配，确保每日更换任务先于每月任务判断，关闭的成就不参与互斥。
    const selected = new Set(targets.map((key) => achievementCatalog[key]));
    this.availableAchievements = (Object.keys(this.achievement2action) as AchievementName[]).filter((name) => selected.has(name));
    this.disableTarget = (key) => {
      onDisableTarget?.(key);
      this.availableAchievements = this.availableAchievements.filter((name) => name !== achievementCatalog[key]);
    };
    this.awa = new AWAApiClient({
      cookie: awaCookie,
      proxy,
      host: awaHost,
      userAgent,
      logRequests
    });
    if (twitchCookie) {
      this.twitchCookie = twitchCookie;
    }
  }
  /**
   * 读取操作历史。
   * @returns `ActionHistory`，readActionHistory 获取到的数据。
   */
  private readActionHistory(): ActionHistory {
    const defaultHistory: ActionHistory = {
      border: {
        date: '',
        used: []
      },
      avatar: {
        date: '',
        used: []
      }
    };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.actionHistoryPath, 'utf8')) as Partial<ActionHistory>;
      return {
        border: {
          date: typeof parsed.border?.date === 'string' ? parsed.border.date : '',
          used: Array.isArray(parsed.border?.used) ? parsed.border.used.filter((id): id is string => typeof id === 'string') : []
        },
        avatar: {
          date: typeof parsed.avatar?.date === 'string' ? parsed.avatar.date : '',
          used: Array.isArray(parsed.avatar?.used) ? parsed.avatar.used.filter((id): id is string => typeof id === 'string') : []
        }
      };
    } catch (_error) {
      return defaultHistory;
    }
  }
  /**
   * 保存操作历史。
   * @param actionHistory - 记录头像或边框更换情况的操作历史，类型为 `ActionHistory`。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  private writeActionHistory(actionHistory: ActionHistory): void {
    atomicWriteFileSync(this.actionHistoryPath, JSON.stringify(actionHistory));
  }
  /**
   * 生成本地日期。
   * @param now - 计算或比较时使用的时间，类型为 `Date`。
   * @returns `string`，localDate 获取或生成的文本内容。
   */
  private localDate(now: Date): string {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  /**
   * 初始化任务状态。
   * @returns `Promise<void>`，异步操作完成后兑现，不携带结果值。
   */
  async init(): Promise<void> {
    new Logger(`${time()}${__('achievementInitializing')}`);
    await this.awa.session.refresh();
    await this.awa.session.verify();
    const collection = await this.awa.achievement.getCollection();
    this.Achievements = collection.achievements;
    this.visibleTabs = collection.visibleTabs;
    new Logger(`${time()}${__('achievementCatalogLoaded', String(this.Achievements.length))}`);
    fs.mkdirSync('data/achievement', {
      recursive: true
    });
    if (!fs.existsSync(this.actionHistoryPath)) {
      atomicWriteFileSync(this.actionHistoryPath, JSON.stringify({
        border: {
          date: '',
          used: []
        },
        avatar: {
          date: '',
          used: []
        }
      }));
    }
  }
  /** 只在整类未展示时按开关尝试。已展示分类内缺少单项时，不能推断该项仍然有效。 */
  private matchAchievements(): void {
    this.incompletedAchievements.length = 0;
    for (const name of this.availableAchievements) {
      const matches = this.Achievements.filter((item) => item.description === name);
      const tab = achievementTabs[name];
      if (matches.some((item) => item.completed)) {
        new Logger(`${time()}${__('achievementAlreadyEarned', name)}`);
        continue;
      }
      if (!matches.length) {
        if (!this.visibleTabs || this.visibleTabs.has(tab)) {
          new Logger(`${time()}${__('achievementNotFound', name)}`);
          continue;
        }
        new Logger(`${time()}${__('achievementTabHidden', tab, name)}`);
      }
      this.incompletedAchievements.push(name);
    }
    new Logger(`${time()}${__('achievementActionableCount', String(this.availableAchievements.length), String(this.incompletedAchievements.length))}`);
  }

  /**
   * 执行任务。
   * @param signal - 用于取消当前异步操作的中止信号，类型为 `AbortSignal | undefined`。
   * @returns `Promise<void>`，异步操作完成后兑现，不携带结果值。
   */
  async run(signal?: AbortSignal): Promise<TaskOutcome> {
    new Logger(`${time()}${__('matching', chalk.yellow('Achievements'))}`);

    const outcomes: TaskOutcome[] = [];
    const runAction = async (name: AchievementName): Promise<void> => {
      new Logger(`${time()}${__('doingAchievement', chalk.yellow(name))}`);
      const outcome = await trackRunStep(name, () => this.achievement2action[name](signal));
      outcomes.push(outcome);
      new Logger(`${time()}${__('achievementActionResult', name, __(`jobStatus_${outcome.status}`))}`);
    };
    this.userAvatarInfo = null;
    this.matchAchievements();
    new Logger(`${time()}${__('doneMatch', chalk.yellow('Achievements'))}`);
    const parallelTasks: AchievementName[] = [];
    for (const name of this.incompletedAchievements) {
      if (signal?.aborted) {
        return {
          status: 'cancelled'
        };
      }
      if (name === achievementCatalog.readNews || name === achievementCatalog.watchVideos || name === achievementCatalog.enterGameVault) {
        parallelTasks.push(name);
      } else {
        await runAction(name);
      }
    }
    // 需要长时间等待的成就各自计时，均可与 Twitch 跟踪并行。
    await Promise.all([
      this.watchTwitchStatus.type.size > 0 && this.watchTwitch(signal),
      ...parallelTasks.map(runAction)
    ]);
    if (signal?.aborted) {
      return {
        status: 'cancelled'
      };
    }
    const partial = outcomes.find((outcome) => outcome.status === 'partial');
    if (partial) {
      return partial;
    }
    if (outcomes.some((outcome) => outcome.status === 'failed')) {
      return {
        status: outcomes.some((outcome) => outcome.status === 'completed') ? 'partial' : 'failed'
      };
    }
    if (this.watchTwitchStatus.type.size) {
      return {
        status: 'partial',
        ...(!this.twitchCookie ? {
          message: __('achievementTwitchSkippedNoCookie')
        } : {})
      };
    }
    return {
      status: outcomes.some((outcome) => outcome.status === 'completed') ? 'completed' : 'skipped'
    };
  }

  /**
   * 执行更换边框成就任务。
   * @returns `Promise<void>`，异步操作完成后兑现，不携带结果值。
   */
  async border25(signal?: AbortSignal): Promise<TaskOutcome> {
    const borderLookup = await this.awa.personalization.getAvatarItems('border');
    const {
      userAvatarInfo: UAI, ids: borders
    } = borderLookup.found ? borderLookup.value : {};
    const existingAvatarInfo = this.userAvatarInfo || UAI;
    if (!borders || !existingAvatarInfo) {
      return {
        status: 'failed'
      };
    }
    const userAvatarInfo = {
      ...existingAvatarInfo
    };
    const borderIds = borders.map((border:Id) => border.id);
    if (borderIds.length < 25) {
      new Logger(`${time()}${__('notEnoughBorders', chalk.yellow('25'))}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }
    new Logger(`${time()}${__('foundEnoughBorders', chalk.green('25'))}`);
    // addLog('找到足够的边框(25个)', TaskStatus.SUCCESS);

    for (let i = 0; i < 25; i++) {
      userAvatarInfo.border = borderIds[i];
      if (signal?.aborted || !(await this.awa.personalization.saveAvatar(userAvatarInfo)).ok) {
        return {
          status: signal?.aborted ? 'cancelled' : 'failed'
        };
      }
      this.userAvatarInfo = userAvatarInfo;

      if (!await sleep(5, signal)) {
        return {
          status: signal?.aborted ? 'cancelled' : 'skipped'
        };
      }
    }
    new Logger(`${time()}${chalk.green(__('doneBorder25'))}`);
    return {
      status: 'completed'
    };
  }

  /**
   * 执行连续一周每日登录成就任务。
   * @param type - 用于选择处理分支的类型，类型为 `"avatar" | "border"`。
   * @returns `Promise<TaskOutcome>`，异步操作完成后兑现，不携带结果值。
   */
  async onceADayForAWeek(type: 'border' | 'avatar', signal?: AbortSignal): Promise<TaskOutcome> {
    const now = new Date();
    const currentHour = now.getHours();

    if (currentHour < 13) {
      new Logger(`${time()}${chalk.yellow(__('currentHourNot13'))}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const today = this.localDate(now);
    const actionHistory = this.readActionHistory();

    if (actionHistory[type]?.date === today) {
      new Logger(`${time()}${__(type === 'border' ? 'todayAlreadyChangedBorder' : 'todayAlreadyChangedAvatar')}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const itemLookup = await this.awa.personalization.getAvatarItems(type);
    const {
      userAvatarInfo: UAI, ids
    } = itemLookup.found ? itemLookup.value : {};
    const existingAvatarInfo = this.userAvatarInfo || UAI;
    if (!ids || !existingAvatarInfo) {
      return {
        status: 'failed'
      };
    }
    const userAvatarInfo = {
      ...existingAvatarInfo
    } as userAvatarInfo;

    const usedIds = actionHistory[type].used || [];
    const availableIds = ids.filter((id: Id) => !usedIds.includes(id.id));

    if (availableIds.length === 0) {
      new Logger(`${time()}${__(type === 'border' ? 'noAvailableBorder' : 'noAvailableAvatar')}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const [selectedId] = availableIds;
    userAvatarInfo[type] = selectedId.id;

    if (signal?.aborted || !(await this.awa.personalization.saveAvatar(userAvatarInfo)).ok) {
      return {
        status: signal?.aborted ? 'cancelled' : 'failed'
      };
    }
    this.userAvatarInfo = userAvatarInfo;
    // addLog(`成功切换到边框 ${selectedBorder.name}`, TaskStatus.SUCCESS);

    actionHistory[type].date = today;
    actionHistory[type].used.push(selectedId.id);
    this.writeActionHistory(actionHistory);

    new Logger(`${time()}${__(`${type}ChangeHistorySaved`)}`);
    return {
      status: 'completed'
    };
  }

  /**
   * 执行连续一年每月登录成就任务。
   * @param type - 用于选择处理分支的类型，类型为 `"avatar" | "border"`。
   * @returns `Promise<TaskOutcome>`，异步操作完成后兑现，不携带结果值。
   */
  async onceAMonthForAYear(type: 'border' | 'avatar', signal?: AbortSignal): Promise<TaskOutcome> {
    if (type === 'border' && this.incompletedAchievements.includes(achievementCatalog.borderWeekly)) {
      new Logger(`${time()}${__('borderOnceADayForAWeekExist', chalk.blue(achievementCatalog.borderWeekly))}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }
    if (type === 'avatar' && this.incompletedAchievements.includes(achievementCatalog.avatarWeekly)) {
      new Logger(`${time()}${__('avatarOnceADayForAYearExist', chalk.blue(achievementCatalog.avatarWeekly))}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const now = new Date();
    const currentDay = now.getDate();

    if (currentDay < 10) {
      new Logger(`${time()}${__('currentDayNot10')}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const currentMonth = this.localDate(now).slice(0, 7);
    const actionHistory = this.readActionHistory();

    if (actionHistory[type].date === currentMonth) {
      new Logger(`${time()}${__(`${type}OnceAMonthForAYearAlreadyDone`)}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const itemLookup = await this.awa.personalization.getAvatarItems(type);
    const {
      userAvatarInfo: UAI, ids
    } = itemLookup.found ? itemLookup.value : {};
    const existingAvatarInfo = this.userAvatarInfo || UAI;
    if (!ids || !existingAvatarInfo) {
      return {
        status: 'failed'
      };
    }
    const userAvatarInfo = {
      ...existingAvatarInfo
    } as userAvatarInfo;

    const usedIds = actionHistory[type].used || [];
    const availableIds = ids.filter((id: Id) => !usedIds.includes(id.id));

    if (availableIds.length === 0) {
      new Logger(`${time()}${__(type === 'border' ? 'noAvailableBorder' : 'noAvailableAvatar')}`);
      return {
        status: signal?.aborted ? 'cancelled' : 'skipped'
      };
    }

    const [selectedId] = availableIds;
    userAvatarInfo[type] = selectedId.id;

    if (signal?.aborted || !(await this.awa.personalization.saveAvatar(userAvatarInfo)).ok) {
      return {
        status: signal?.aborted ? 'cancelled' : 'failed'
      };
    }
    this.userAvatarInfo = userAvatarInfo;
    // addLog(`成功切换到边框 ${selectedBorder.name}`, TaskStatus.SUCCESS);

    actionHistory[type].date = currentMonth;
    actionHistory[type].used.push(selectedId.id);
    this.writeActionHistory(actionHistory);

    new Logger(`${time()}${__(`${type}ChangeHistorySaved`)}`);
    return {
      status: 'completed'
    };
  }

  /**
   * 添加 Twitch 观看任务。
   * @param type - 用于选择处理分支的类型，类型为 `"hive" | "nexus"`。
   * @returns `Promise<TaskOutcome>`，异步操作完成后兑现，不携带结果值。
   */
  async addWatchTwitch(type: 'hive' | 'nexus'): Promise<TaskOutcome> {
    try {
      this.watchTwitchStatus.type.add(type);
      return {
        status: 'completed'
      };
    } catch (error) {
      new Logger(`${time()}${__('addWatchTwitchFailed', (error as Error).toString())}`);
      return {
        status: 'failed'
      };
    }
  }

  /**
   * 执行 Twitch 观看任务。
   * @param signal - 用于取消当前异步操作的中止信号，类型为 `AbortSignal | undefined`。
   * @returns `Promise<TaskOutcome>`，异步操作完成后兑现，不携带结果值。
   */
  async watchTwitch(signal?: AbortSignal): Promise<void> {
    if (!this.twitchCookie) {
      new Logger(`${time()}${__('achievementTwitchSkippedNoCookie')}`);
      return;
    }
    if (this.watchTwitchStatus.type.size === 0) {
      new Logger(`${time()}${__('achievementTwitchSkippedNoMatch')}`);
      return;
    }
    if (signal?.aborted) {
      new Logger(`${time()}${__('achievementTwitchSkippedCancelled')}`);
      return;
    }
    new Logger(`${time()}${__('achievementTwitchStarted', [...this.watchTwitchStatus.type].join(', '))}`);
    this.watchTwitchStatus.running = true;
    let preferNexus = false;
    let nextGoalCheck = Date.now() + 300000;
    while (this.watchTwitchStatus.running && !signal?.aborted) {
      try {
        this.twitch = new TwitchClient({
          cookie: this.twitchCookie,
          proxy: this.proxy,
          logRequests: this.awa.context.logRequests
        });
        await this.twitch.session.verify();
        if (!await ensureTwitchAuthorization(this.twitch, this.awa)) {
          return;
        }
        if (Date.now() >= nextGoalCheck) {
          const achievements = await this.awa.achievement.getAll();
          for (const type of this.watchTwitchStatus.type) {
            const description = type === 'hive' ? achievementCatalog.twitchHive : achievementCatalog.twitchNexus;
            if (achievements.some((achievement) => achievement.description === description && achievement.completed)) {
              this.watchTwitchStatus.type.delete(type);
            }
          }
          nextGoalCheck = Date.now() + 300000;
          if (!this.watchTwitchStatus.type.size) {
            this.stop(); return;
          }
        }
        const {
          Hive, Nexus
        } = await this.awa.twitch.getAvailableStreams();
        new Logger(`${time()}${__('foundHiveLive', chalk.yellow(Hive.length))}`);
        new Logger(`${time()}${__('foundNexusLive', chalk.yellow(Nexus.length))}`);
        const candidates = [
          ...(this.watchTwitchStatus.type.has('hive') ? Hive : []),
          ...(this.watchTwitchStatus.type.has('nexus') ? Nexus : [])
        ];
        if (preferNexus) {
          candidates.sort((a, b) => Number(Nexus.includes(b)) - Number(Nexus.includes(a)));
        }
        preferNexus = !preferNexus;
        const trackingLookup = await this.twitch.channels.findTracking(candidates);
        if (!trackingLookup.found) {
          if (!await sleep(5 * 60, signal)) {
            return;
          }
          continue;
        }
        const trackingResult = await this.trackTwitchChannel(trackingLookup.value, signal);
        if (trackingResult === 'refresh') {
          continue;
        }
        if (trackingResult === 'retry') {
          new Logger(`${time()}${__('watchTwitchAfter5min')}`);
          if (!await sleep(5 * 60, signal)) {
            return;
          }
          continue;
        }
        return;
      } catch (error) {
        if (signal?.aborted || !this.watchTwitchStatus.running) {
          return;
        }
        new Logger(`${time()}${__('watchTwitchFailed', (error as Error).toString())}`);
        new Logger(`${time()}${__('watchTwitchAfter5min')}`);
        if (!await sleep(5 * 60, signal)) {
          return;
        }
      } finally {
        this.twitch = null;
      }
    }
  }

  /**
   * 跟踪 Twitch 频道观看进度。
   * @param info - 提交 Twitch 跟踪请求所需的频道信息，类型为 `TwitchChannelTrackingInfo`。
   * @param signal - 用于取消当前异步操作的中止信号，类型为 `AbortSignal | undefined`。
   * @param heartbeatIntervalSeconds - 两次心跳之间的等待秒数；生产环境固定使用 60 秒。
   * @returns 直播不可用时返回 retry，凭证到期时返回 refresh，任务停止时返回 stopped。
   */
  private async trackTwitchChannel(
    info: TwitchChannelTrackingInfo,
    signal?: AbortSignal,
    heartbeatIntervalSeconds = 60
  ): Promise<'retry' | 'stopped' | 'refresh'> {
    const expires = trackingExpiry(info.jwt);
    if (expires <= Date.now()) {
      return 'retry';
    }
    while (this.watchTwitchStatus.running && !signal?.aborted) {
      if (Date.now() >= expires) {
        return 'refresh';
      }
      const logger = new Logger(`${time()}${__('sendingOnlineTrack', chalk.yellow('Twitch'))}`, false);
      const result = await this.awa.twitch.sendTrack(info);
      logger.log(result.success ? chalk.green(`${__('logStatusOk')} (${result.state})`) : chalk.red(`${__('logStatusError')} (${result.state})`));
      if (result.state === 'streamer_offline' || result.state === 'no_channel_found') {
        new Logger(`${time()}${chalk.blue(result.state === 'streamer_offline'
          ? __('liveOffline', chalk.yellow(info.channelId))
          : __('noChannelFound', chalk.yellow(info.channelId)))}`);
        return 'retry';
      }
      if (!result.success) {
        throw new Error(`AWA Twitch tracking failed: ${result.state}`);
      }
      // 达到每日 ARP 上限后，仍需继续累计成就观看时长。
      if (!await sleep(heartbeatIntervalSeconds, signal)) {
        return 'stopped';
      }
    }
    return 'stopped';
  }

  /**
   * 停止任务。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  stop(): void {
    if (this.watchTwitchStatus.running) {
      new Logger(`${time()}${__('achievementTwitchStopRequested')}`);
    }
    this.watchTwitchStatus.running = false;
  }

  /**
   * 释放任务资源。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  destroy(): void {
    new Logger(`${time()}${__('achievementReleasingState')}`);
    this.twitch = null;
    this.watchTwitchStatus = {
      running: false,
      type: new Set()
    };

    // 清空数组。
    if (this.availableAchievements) {
      this.availableAchievements.length = 0;
    }
    if (this.Achievements) {
      this.Achievements.length = 0;
    }
    if (this.incompletedAchievements) {
      this.incompletedAchievements.length = 0;
    }
  }
}
