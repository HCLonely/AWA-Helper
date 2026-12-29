/**
 * @file src/tools/process/ProcessLock.ts
 * @description 使用原子锁文件阻止重复进程，并安全恢复过期或异常锁。
 */
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

type LockData = {
  pid: number
  startedAt: string
  owner: string
};

const isProcessRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 无权限或检查失败时不可断定进程已退出。
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

class ProcessLock {
  private static readonly malformedLockGraceMs = 30_000;
  private contents?: string;
  private readonly lockPath: string;

  constructor(lockPath: string) {
    this.lockPath = path.resolve(lockPath);
  }

  async acquire(): Promise<boolean> {
    await fs.promises.mkdir(path.dirname(this.lockPath), {
      recursive: true
    });
    if (this.tryCreate()) {
      return true;
    }
    const state = this.lockState();
    if (state !== 'stale') {
      return state === 'missing' && this.tryCreate();
    }

    // 只有恢复旧锁需要串行化。获得恢复权后重新读取，避免删除其他竞争者刚写入的新锁。
    const guard = `${this.lockPath}.recovery`;
    const marker = `${process.pid}-${randomUUID()}`;
    if (!this.claimRecovery(guard, marker)) {
      return false;
    }
    try {
      if (this.lockState() === 'stale') {
        fs.unlinkSync(this.lockPath);
      }
      return this.tryCreate();
    } finally {
      this.clearRecovery(guard, marker);
    }
  }

  private tryCreate(): boolean {
    const data: LockData = {
      pid: process.pid,
      startedAt: new Date().toISOString(),
      owner: randomUUID()
    };
    const contents = JSON.stringify(data);
    try {
      fs.writeFileSync(this.lockPath, contents, {
        flag: 'wx',
        mode: 0o600
      });
      this.contents = contents;
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return false;
      }
      throw error;
    }
  }

  private lockState(): 'busy' | 'missing' | 'stale' {
    try {
      let pid: number | undefined;
      try {
        pid = (JSON.parse(fs.readFileSync(this.lockPath, 'utf8')) as Partial<LockData> | null)?.pid;
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          throw error;
        }
      }
      if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff) {
        return isProcessRunning(pid) ? 'busy' : 'stale';
      }
      // 兼容其他启动器独占创建文件后还未写完元数据的短暂窗口。
      return Date.now() - fs.statSync(this.lockPath).mtimeMs >= ProcessLock.malformedLockGraceMs ? 'stale' : 'busy';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return 'missing';
      }
      throw error;
    }
  }

  /** 原子发布非空目录。即使恢复进程崩溃，也只能按唯一文件名清理已退出的持有者。 */
  private claimRecovery(guard: string, marker: string): boolean {
    const candidate = `${guard}-${marker}`;
    fs.mkdirSync(candidate, {
      mode: 0o700
    });
    let claimed = false;
    try {
      fs.writeFileSync(path.join(candidate, marker), '');
      if (fs.existsSync(guard)) {
        const entries = fs.readdirSync(guard);
        if (entries.length > 0) {
          const match = /^(\d+)-[a-f0-9-]+$/.exec(entries[0]);
          if (entries.length !== 1 || !match || isProcessRunning(Number(match[1]))) {
            return false;
          }
          this.clearRecovery(guard, entries[0]);
        } else {
          fs.rmdirSync(guard);
        }
      }
      fs.renameSync(candidate, guard);
      claimed = true;
      return true;
    } catch (error) {
      if (['ENOENT', 'EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) {
        return false;
      }
      throw error;
    } finally {
      if (!claimed) {
        this.clearRecovery(candidate, marker);
      }
    }
  }

  private clearRecovery(directory: string, marker: string): void {
    try {
      fs.unlinkSync(path.join(directory, marker));
      fs.rmdirSync(directory);
    } catch (_error) {
      // 仅删除自己的标记和空目录。其他进程可能已完成清理或取得恢复权。
    }
  }

  async release(): Promise<void> {
    this.releaseSync();
  }

  releaseSync(): void {
    const expected = this.contents;
    this.contents = undefined;
    if (!expected) {
      return;
    }
    try {
      // 更新器可能已将锁移交给安装进程，旧持有者不得释放新锁。
      if (fs.readFileSync(this.lockPath, 'utf8') === expected) {
        fs.unlinkSync(this.lockPath);
      }
    } catch (_error) {
      // 已退出进程留下的锁将在下次启动时恢复。
    }
  }
}

export { ProcessLock };
