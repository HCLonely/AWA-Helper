import { setTimeout as delay } from 'timers/promises';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';

/** Windows 可能短暂占用目标文件。只重试写入，避免再次提交浏览记录。 */
export const saveProgress = async (file: string, progress: object): Promise<void> => {
  const data = JSON.stringify(progress);
  for (let attempt = 0; ; attempt++) {
    try {
      atomicWriteFileSync(file, data);
      return;
    } catch (error) {
      const {
        code
      } = error as NodeJS.ErrnoException;
      if (attempt >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) {
        throw error;
      }
      await delay(50 * (attempt + 1));
    }
  }
};
