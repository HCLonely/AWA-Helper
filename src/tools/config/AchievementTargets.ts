import * as fs from 'fs';
import { basename, dirname, join } from 'path';
import type { AchievementTarget } from '../../core/Achievement/catalog';
import { loadConfig } from './ConfigLoader';
import { atomicWriteFileSync, updateYamlFieldsSync } from './YamlConfig';

/** 保存开关时还没有已验证的账号。先按配置记录请求，由下一次运行重置对应账号。 */
export const gameVaultResetFile = (file: string): string => join(dirname(file), 'data', 'achievement', `game-vault-reset-${basename(file)}.pending`);

export const requestGameVaultReset = (file: string, targets?: AchievementTarget[], previous?: AchievementTarget[]): void => {
  if (!targets?.includes('enterGameVault') || (previous ?? loadConfig(file).manager.achievement.targets).includes('enterGameVault')) {
    return;
  }
  const pending = gameVaultResetFile(file);
  fs.mkdirSync(dirname(pending), {
    recursive: true
  });
  atomicWriteFileSync(pending, '');
};

/** 只修改一个成就。长任务运行期间用户可能改过其他开关，不能从启动时的配置快照回写。 */
export const setAchievementTarget = (file: string, key: AchievementTarget, enabled: boolean): AchievementTarget[] => {
  const current = loadConfig(file).manager.achievement.targets;
  if (current.includes(key) === enabled) {
    return current;
  }
  const targets = enabled ? [...current, key] : current.filter((item) => item !== key);
  requestGameVaultReset(file, targets, current);
  updateYamlFieldsSync(file, {
    'manager.achievement.targets': targets
  });
  return targets;
};
