/**
 * @file src/tools/update/linuxManager.ts
 * @description Linux 手动更新只停止本目录锁指向且可验证身份的实例。
 */
import * as fs from 'fs';
import * as path from 'path';
import { setTimeout as delay } from 'timers/promises';

const readLock = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
      return false;
    }
    throw error;
  }
};

/** 校验通过且新版本已就绪后才请求退出。无法验证、超时或其他实例接管时中止安装。 */
export const stopLinuxManagerForUpdate = async (directory: string, timeoutMs = 30_000): Promise<void> => {
  const root = fs.realpathSync(directory);
  const lock = path.join(root, 'data', 'manager.lock');
  const contents = readLock(lock);
  if (contents === undefined) {
    return;
  }
  let pid: number;
  try {
    ({
      pid
    } = JSON.parse(contents));
  } catch (error) {
    throw new Error('Cannot read data/manager.lock. Stop AWA-Helper manually before updating.', {
      cause: error
    });
  }
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0x7fffffff || pid === process.pid) {
    throw new Error('Invalid PID in data/manager.lock. Stop AWA-Helper manually before updating.');
  }
  if (!isRunning(pid)) {
    return;
  }
  const proc = `/proc/${pid}`;
  if (fs.readlinkSync(`${proc}/cwd`) !== root ||
      fs.readlinkSync(`${proc}/exe`) !== fs.realpathSync(path.join(root, 'AWA-Helper')) ||
      readLock(lock) !== contents) {
    throw new Error('The running process does not match this installation. Update cancelled.');
  }

  process.kill(pid, 'SIGTERM');
  const deadline = Date.now() + timeoutMs;
  while (isRunning(pid)) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for AWA-Helper to exit. Update cancelled.');
    }
    await delay(200);
  }
  const current = readLock(lock);
  if (current !== undefined && current !== contents) {
    throw new Error('Another AWA-Helper instance has started. Update cancelled.');
  }
};
