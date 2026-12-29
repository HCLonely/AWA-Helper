/**
 * @file src/core/Manager/RunHistory.ts
 * @description 记录子任务执行结果并保存有容量上限的运行历史。
 */
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { AsyncLocalStorage } from 'async_hooks';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';
import { safeErrorMessage } from '../../tools/logging/sanitize';
import type { JobName, JobStatus } from './Job';

export type RunSource = 'manual' | 'schedule' | 'once';
export interface RunStep {
  name: string;
  status: string;
  startedAt: string;
  finishedAt?: string;
  message?: string
}
export interface RunRecord {
  id: string;
  name: JobName;
  source: RunSource;
  status: JobStatus | 'interrupted';
  startedAt: string;
  finishedAt?: string;
  message?: string;
  steps: RunStep[];
}

const context = new AsyncLocalStorage<{
  history: RunHistory;
  id: string;
  signal?: AbortSignal
}>();
export const withRunHistory = <T>(history: RunHistory, id: string, action: () => Promise<T>, signal?: AbortSignal): Promise<T> => context.run({
  history,
  id,
  signal
}, action);

/** 记录子任务结果，避免平台客户端与 Manager 耦合。 */
export const trackRunStep = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
  const scope = context.getStore();
  const step: RunStep = {
    name,
    status: 'running',
    startedAt: new Date().toISOString()
  };
  scope?.history.step(scope.id, step);
  try {
    const result = await action();
    const outcome = result && typeof result === 'object' ? result as {
      status?: string;
      ok?: boolean;
      message?: string;
      error?: unknown;
      reason?: string
    } : undefined;
    step.status = outcome?.status || (result === false || outcome?.ok === false ? 'failed' : 'completed');
    const message = outcome?.message || outcome?.error || (outcome?.ok === false ? outcome.reason : undefined);
    step.message = message ? safeErrorMessage(message).slice(0, 1000) : undefined;
    return result;
  } catch (error) {
    step.status = 'failed';
    step.message = safeErrorMessage(error).slice(0, 1000);
    throw error;
  } finally {
    if (scope?.signal?.aborted) {
      step.status = 'cancelled';
    }
    step.finishedAt = new Date().toISOString();
    scope?.history.step(scope.id, step);
  }
};

/** 以原子方式保存有容量上限的快照，仅显式启用的运行时存储会写入磁盘。 */
export class RunHistory {
  private records: RunRecord[] = [];
  private file?: string;
  private limit = 200;
  private pendingSave?: NodeJS.Timeout;
  storageError?: string;

  open(file: string, limit = 200): void {
    this.flush();
    this.records = [];
    this.storageError = undefined;
    this.file = file;
    this.limit = limit;
    fs.mkdirSync(path.dirname(file), {
      recursive: true
    });
    if (fs.existsSync(file)) {
      try {
        if (fs.statSync(file).size > 16 * 1024 * 1024) {
          throw new Error('Run history exceeds 16 MiB');
        }
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (data.version !== 1 || !Array.isArray(data.runs) || data.runs.some((run: RunRecord) => !run || !['dailyQuest', 'achievement', 'artifact'].includes(run.name) || typeof run.id !== 'string' ||
          !Number.isFinite(Date.parse(run.startedAt)) || !['manual', 'schedule', 'once'].includes(run.source) ||
          !['idle', 'running', 'stopping', 'completed', 'partial', 'skipped', 'failed', 'cancelled', 'interrupted'].includes(run.status) ||
          !Array.isArray(run.steps) || run.steps.length > 100 || run.steps.some((step) => !step || typeof step.name !== 'string' || typeof step.status !== 'string' || !Number.isFinite(Date.parse(step.startedAt))))) {
          throw new Error('Invalid run history format');
        }
        this.records = data.runs.slice(-limit);
      } catch (error) {
        // 保留损坏的数据以便排查，避免用空历史覆盖。
        this.storageError = safeErrorMessage(error);
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      }
    }
    const now = new Date().toISOString();
    this.records.forEach((run) => {
      if (run.status === 'running' || run.status === 'stopping') {
        run.status = 'interrupted';
        run.finishedAt = now;
        run.message = 'Manager stopped before this run finished';
        run.steps.forEach((step) => {
          if (step.status === 'running') {
            step.status = 'interrupted'; step.finishedAt = now;
          }
        });
      }
    });
    this.save();
  }

  begin(name: JobName, source: RunSource): string {
    const id = randomUUID();
    this.records.push({
      id,
      name,
      source,
      status: 'running',
      startedAt: new Date().toISOString(),
      steps: []
    });
    this.prune();
    this.save();
    return id;
  }

  finish(id: string, status: JobStatus, message?: string): void {
    const run = this.records.find((item) => item.id === id);
    if (!run) {
      return;
    }
    Object.assign(run, {
      status,
      finishedAt: new Date().toISOString(),
      message: message ? safeErrorMessage(message).slice(0, 1000) : undefined
    });
    this.prune();
    this.save();
  }

  step(id: string, step: RunStep): void {
    const run = this.records.find((item) => item.id === id);
    if (!run) {
      return;
    }
    const existing = run.steps.findIndex((item) => item.name === step.name && item.startedAt === step.startedAt);
    if (existing >= 0) {
      run.steps[existing] = {
        ...step
      };
    } else if (run.steps.length < 100) {
      run.steps.push({
        ...step
      });
    } else {
      return;
    }
    // 内存状态供界面立即读取。首次变更后最多等待 250 ms，连续更新不会推迟写入。
    if (this.file && !this.pendingSave) {
      this.pendingSave = setTimeout(() => this.save(), 250);
      this.pendingSave.unref();
    }
  }

  /** 退出或切换历史文件前刷新未保存的步骤。作业开始、结束仍立即保存。 */
  flush(): void {
    if (this.pendingSave) {
      this.save();
    }
  }

  list(limit = this.limit): RunRecord[] {
    return structuredClone(this.records.slice(-limit).reverse());
  }

  failures(name: JobName): number {
    let count = 0;
    for (let index = this.records.length - 1; index >= 0; index--) {
      const run = this.records[index];
      if (run.name !== name || ['running', 'stopping', 'skipped'].includes(run.status)) {
        continue;
      }
      if (!['failed', 'partial', 'interrupted'].includes(run.status)) {
        break;
      }
      count++;
    }
    return count;
  }

  private prune(): void {
    while (this.records.length > this.limit) {
      const index = this.records.findIndex((run) => !['running', 'stopping'].includes(run.status));
      if (index < 0) {
        break;
      }
      this.records.splice(index, 1);
    }
  }

  private save(): void {
    clearTimeout(this.pendingSave);
    this.pendingSave = undefined;
    if (!this.file) {
      return;
    }
    try {
      let content = JSON.stringify({
        version: 1,
        runs: this.records
      });
      while (Buffer.byteLength(content) > 8 * 1024 * 1024) {
        const index = this.records.findIndex((run) => !['running', 'stopping'].includes(run.status));
        if (index < 0) {
          break;
        }
        this.records.splice(index, 1);
        content = JSON.stringify({
          version: 1,
          runs: this.records
        });
      }
      atomicWriteFileSync(this.file, content);
    } catch (error) {
      this.storageError = safeErrorMessage(error);
    }
  }
}
