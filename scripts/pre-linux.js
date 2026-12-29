/**
 * @file scripts/pre-linux.js
 * @description 准备 Linux 发布所需的目录和文件。
 */
const fs = require('fs');

fs.copyFileSync('install.sh', 'output/install.sh');

fs.rmSync('output/AWA-Helper.exe', {
  force: true
});
fs.rmSync('output/AWA-DailyQuest.bat', {
  force: true
});
fs.rmSync('output/AWA-Manager.bat', {
  force: true
});
fs.rmSync('output/update.bat', {
  force: true
});

// 用可执行文件自身解析管理进程锁，脚本无需依赖 pidof 或额外的 JSON 解析器。
const writeLauncher = (name, command) => {
  const lines = [
    '#!/bin/sh',
    'set -eu',
    'CDPATH="" cd -P "$(dirname -- "$0")" || exit 1'
  ];
  if (command === '--update') {
    lines.push(
      'for marker in ./AWA-Update.sh ./.service/install-service.sh ./.service/awa-helper.service ./.service/awa-helper; do',
      '  if [ -f "$marker" ]; then',
      '    echo "Linux service installation detected. Run ./AWA-Update.sh or follow the manual service update guide." >&2',
      '    exit 1',
      '  fi',
      'done'
    );
  }
  lines.push('chmod +x ./AWA-Helper', `exec ./AWA-Helper ${command}`, '');
  const target = `output/${name}.sh`;
  fs.writeFileSync(target, lines.join('\n'));
  fs.chmodSync(target, 0o755);
};

writeLauncher('AWA-Manager', '--manager');
writeLauncher('AWA-DailyQuest', '--daily');
writeLauncher('update', '--update');
