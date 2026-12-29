/**
 * @file src/core/Manager/Scheduler.ts
 * @description 将 Cron 配置转换为 Manager 作业请求，并管理计划任务的启停。
 */
import type { JobName } from './Job';
import * as cron from 'node-cron';
import type { NormalizedManagerConfig } from '../../tools/config/types';
import { Logger, time } from '../../tools';
import type { JobCoordinator } from './JobCoordinator';

class Scheduler {
  private readonly tasks = new Map<string, cron.ScheduledTask>();
  private started = false;
  private generation = 0;
  private readonly cancellations = new Map<JobName, number>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly restartVersions = new Map<string, number>();

  /**
   * 初始化 Scheduler 实例。
   * @param coordinator - 负责协调作业启动与停止的协调器，类型为 `JobCoordinator`。
   * @param config - 控制当前操作行为的配置，类型为 `NormalizedManagerConfig`。
   */
  constructor(private readonly coordinator: JobCoordinator, private config: NormalizedManagerConfig) {}

  /**
   * 启动任务。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  start(): void {
    if (this.started || this.coordinator.isClosing) {
      return;
    }
    this.started = true;
    if (this.config.dailyQuestCron) {
      this.schedule('dailyQuest', this.config.dailyQuestCron, () => this.restart('dailyQuest'));
    }
    if (this.config.achievement.enable) {
      this.schedule('achievement', this.config.achievement.cron, () => this.restart('achievement'));
    }
    this.config.artifacts.forEach(({
      cron: expression, ids
    }, index) => {
      this.schedule(`artifact#${index + 1}`, expression, () => this.restart('artifact', ids));
    });
    new Logger(`${time()}${__('schedulerStarted', String(this.tasks.size))}`);
  }

  /**
   * 停止任务。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  stop(): void {
    this.generation++;
    if (this.tasks.size > 0) {
      new Logger(`${time()}${__('schedulerStopping', String(this.tasks.size))}`);
    }
    this.tasks.forEach((task) => task.destroy());
    this.tasks.clear();
    this.started = false;
  }

  /**
   * 用新配置替换当前调度计划；仅在调度器已经启动时重新注册任务。
   * @param config - 最新的标准 Manager 配置。
   */
  reload(config: NormalizedManagerConfig): void {
    const shouldRestart = this.started;
    this.stop();
    this.config = config;
    if (shouldRestart) {
      this.start();
    }
  }

  /**
   * 调度任务。
   * @param name - 与计划列表中的名称对应。
   * @param expression - 定义任务执行时间的 Cron 表达式，类型为 `string`。
   * @param action - 满足条件时调用的处理函数，类型为 `() => Promise<unknown>`。
   * @returns `void`，该函数仅执行副作用，不返回值。
   */
  private schedule(name: string, expression: string, action: () => Promise<unknown>): void {
    let task: cron.ScheduledTask | undefined;
    try {
      task = Scheduler.createTask(expression, this.config.timezone, () => {
        new Logger(`${time()}${__('schedulerTriggered', name)}`);
        void action()
          .then(() => new Logger(`${time()}${__('schedulerTriggerCompleted', name)}`))
          .catch((error) => new Logger(`${time()}${__('schedulerTriggerFailed', name, error instanceof Error ? error.message : String(error))}`));
      });
      task.start();
      this.tasks.set(name, task);
    } catch {
      // 即使语法合法也可能不存在下次执行日期，例如 2 月 31 日。
      void task?.destroy();
      new Logger(`${time()}${__('invalidCronExpression', expression)}`);
      return;
    }
    new Logger(`${time()}${__('schedulerRegistered', name, expression)}`);
  }

  private definitions(): Array<{
    name: string;
    job: JobName;
    cron: string;
    ids?: number[]
  }> {
    return [
      ...(this.config.dailyQuestCron ? [{
        name: 'dailyQuest',
        job: 'dailyQuest' as const,
        cron: this.config.dailyQuestCron
      }] : []),
      ...(this.config.achievement.enable ? [{
        name: 'achievement',
        job: 'achievement' as const,
        cron: this.config.achievement.cron
      }] : []),
      ...this.config.artifacts.map((item, index) => ({
        ...item,
        name: `artifact#${index + 1}`,
        job: 'artifact' as const
      }))
    ];
  }

  /** 注册、预览和已注册任务使用相同的解析器、时区与日历规则。 */
  private static createTask(expression: string, timezone: string | undefined, action: () => void): cron.ScheduledTask {
    if (!cron.validate(expression)) {
      throw new Error('Invalid cron expression');
    }
    // 在注册临时任务前校验时区，避免无效时区导致 destroy() 也抛错，遗留无效任务。
    const zone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    new Intl.DateTimeFormat('en', {
      timeZone: zone
    });
    return cron.createTask(expression, action, {
      timezone: zone
    });
  }

  static preview(expression: string, timezone: string): string[] {
    const task = Scheduler.createTask(expression, timezone, () => {});
    try {
      return task.getNextRuns(5).map((date) => date.toISOString());
    } finally {
      void task.destroy();
    }
  }

  list() {
    const timezone = this.config.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    return this.definitions().map((item) => {
      const task = this.tasks.get(item.name);
      const schedule = {
        ...item,
        timezone,
        active: !!task
      };
      try {
        const nextRuns = task
          ? task.getNextRuns(5).map((date) => date.toISOString())
          : Scheduler.preview(item.cron, timezone);
        return {
          ...schedule,
          nextRuns
        };
      } catch {
        // 单个旧配置或无可用日期的表达式不能影响其他计划。
        return {
          ...schedule,
          nextRuns: [],
          previewError: true
        };
      }
    });
  }

  /**
   * 重新启动任务。
   * @param name - 用于定位目标对象的名称，类型为 `"dailyQuest" | "achievement" | "artifact"`。
   * @param payload - 当前请求或操作使用的数据内容，类型为 `unknown`。
   * @returns `Promise<unknown>`，目标作业重新启动后产生的异步结果。
   */
  cancelPending(name: JobName): void {
    this.cancellations.set(name, (this.cancellations.get(name) || 0) + 1);
  }

  private restart(name: 'dailyQuest' | 'achievement' | 'artifact', payload?: unknown): Promise<unknown> {
    const cancellation = this.cancellations.get(name);
    const notCancelled = (): boolean => this.cancellations.get(name) === cancellation;
    const {
      generation
    } = this;
    const version = (this.restartVersions.get(name) || 0) + 1;
    this.restartVersions.set(name, version);
    const current = (): boolean => notCancelled() && this.started && generation === this.generation && !this.coordinator.isClosing &&
      (name === 'artifact' || this.restartVersions.get(name) === version);
    const previous = name === 'artifact' ? this.pending.get(name) : undefined;
    const completion = (previous ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (!current()) {
        return;
      }
      new Logger(`${time()}${__('schedulerRestarting', name)}`);
      await this.coordinator.stop(name);
      if (current()) {
        return this.coordinator.start(name, payload, 'schedule');
      }
    }).finally(() => {
      if (this.pending.get(name) === completion) {
        this.pending.delete(name);
      }
    });
    this.pending.set(name, completion);
    return completion;
  }
}

export { Scheduler };
