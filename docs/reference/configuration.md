# 配置文件

AWA-Helper 使用 YAML 配置。在程序运行目录中复制示例：

```bash
cp config/config.example.yml config/config.yml
```

YAML 对缩进敏感，请使用空格，不要使用 Tab。完整且持续更新的字段列表以 [`config.example.yml`](https://github.com/HCLonely/AWA-Helper/blob/main/config.example.yml) 为准。

## 配置路径与校验

程序先将工作目录切换到入口文件所在目录，再按以下顺序查找配置，使用第一个存在的文件：

1. `config.yml`
2. `config/config.yml`
3. 如果运行目录名以 `dist` 或 `output` 结尾，再查找上一级的 `config.yml` 和 `config/config.yml`。

源码构建推荐使用 `output/config/config.yml`。已有根目录配置的用户应注意优先级，避免修改了未加载的文件。启动与 WebUI 保存都会校验 YAML 和字段；WebUI 校验失败时不会覆盖原文件。设置保存和手动编辑的生效方式见 [WebUI 与日志](/guide/webui)。

## 基础设置

```yaml
language: zh
webUI:
  enable: true
  port: 2345
  local: true
timeout: 86400
logsExpire: 30
logsMaxMB: 512
debug:
  http: false
TLSRejectUnauthorized: true
autoUpdate: false
```

| 字段 | 说明 |
| --- | --- |
| `language` | 界面和日志语言，支持 `zh` 与 `en` |
| `webUI.enable` | 是否启用 WebUI |
| `webUI.port` | WebUI 监听端口 |
| `webUI.local` | 非容器环境中，`true` 仅监听 `127.0.0.1`；官方容器始终监听 `0.0.0.0` |
| `timeout` | 单次 DailyQuest 超时秒数，`0` 表示不限制；超时停止该次任务，常驻 Manager 继续运行 |
| `logsExpire` | 日志保留天数，`0` 表示不限制 |
| `logsMaxMB` | 日志总容量预算，默认 `512` MiB；`0` 关闭容量限制，当天及正在写入的日志不会删除 |
| `debug.http` | 默认 `false`；开启后记录 HTTP 地址、状态码和耗时，不记录请求头、请求体和 URL 查询参数 |
| `TLSRejectUnauthorized` | 是否校验 TLS 证书 |
| `autoUpdate` | 启动时下载、校验新版，并在进程退出后安装。默认关闭，官方 Docker 镜像和安装器管理的 Linux 服务忽略此项 |

`logsExpire` 和 `logsMaxMB` 独立生效；仅将其中一项设为 `0` 不会关闭另一项。日志清理在启动时及之后每小时执行，先处理较早的日志。因为保留当天及正在写入的文件，总容量可能暂时超过预算。

启用 HTTPS 时，`webUI.ssl.key` 和 `webUI.ssl.cert` 必须同时填写；证书路径相对于实际加载的 `config.yml` 所在目录。`UA` 可设置请求使用的浏览器 User-Agent。

## Manager 调度

```yaml
manager:
  secret: ''
  # timezone: Asia/Shanghai
  historyLimit: 200
  dailyQuest:
    cron: '3 30 14,21 * * *'
  achievement:
    enable: false
    cron: '0 14 * * *'
    targets: [borderWeekly, borderMonthly, avatarWeekly, avatarMonthly]
  artifacts:
    - cron: '7 29 9 * * 1'
      ids: [636, 17056, 30235]
```

- `secret` 是 Manager API 密钥；留空时首次启动会自动生成。少于 16 个字符时程序会记录安全警告，但不会拒绝启动。
- `dailyQuest.cron` 支持五段（分、时、日、月、周）或六段（开头增加秒）的 Cron 表达式；空字符串关闭 DailyQuest 定时计划（需同时移除旧 `managerServer` 中的 `cron` / `corn`，避免回退到旧计划）。使用 `manager.timezone` 指定的 IANA 时区；留空或省略时使用系统时区。
- `achievement.enable` 控制定时成就任务。`achievement.targets` 指定手动和定时运行时自动完成的成就，可在 [WebUI 首页](/guide/webui#选择自动完成的成就) 修改。省略时使用示例中的四项，设为 `[]` 时全部关闭。其他可选项为 `border25`、`twitchHive`、`twitchNexus`、`readNews`、`watchVideos` 和 `enterGameVault`。
  - `readNews` 对应 `Read 1000 News Articles`，`watchVideos` 对应 `Watch 1000 Videos`。两项都从第 35 页倒序浏览，先处理第 35、34 页，再处理第 33、32 页，依此类推。
  - 新闻和视频可以同时运行，按账号分别保存进度。中途停止或跨日后，下一次运行会先读完这批剩余的帖子。按系统本地日期计算，每项每天最多浏览两页、30 个帖子，每两个帖子间随机等待 1～3 分钟。建议每天调度一次，预留约 90 分钟。
  - 帖子返回 404、410，或补查旧进度后仍找不到链接时，程序会跳过该帖并继续处理。浏览记录被拒绝时，下次运行重试一次，再次被拒绝才跳过。跳过的帖子 ID 单独保存在进度文件的 `skippedIds` 中，不计入已读数。取消、限流或网络异常时保留当前进度。
  - 每项浏览完第 1 页后都会停止并复查对应成就。若仍未完成，程序会记录提示，并在启用 `pusher.enable` 时推送一次。推送失败会在下次运行成就任务时重试。
  - `enterGameVault` 对应 `Enter Game-Vault 24 times`。每天最多访问 [Game-Vault](https://na.alienwarearena.com/marketplace/game-vault) 30 次，每次打开页面后以该页链接为目标发送心跳，两次访问之间随机等待 1～3 分钟。进度按账号保存，同日重启可继续。
  - 当天完成 30 次访问和心跳才计入天数。累计满 4 天（无需连续）后，程序会复查成就。若仍未完成，程序会自动关闭 `enterGameVault`，并在启用 `pusher.enable` 时推送提醒。手动重新开启后，下次运行会重置当前账号的本地访问次数、累计天数和等待时间，当天即可开始新一轮。
- `artifacts` 可配置多组遗物 ID 与切换时间；每组 `ids` 必须恰好包含三个互不相同的正整数。两次更换应至少间隔 24 小时。

示例 `3 30 14,21 * * *` 表示每天 `14:30:03` 和 `21:30:03` 执行；`0 14 * * *` 表示每天 `14:00:00`。计划触发会先停止同名任务再启动新任务，请根据实际运行时长设置间隔和 `timeout`，避免任务未完成就被下一次计划重启。

新增字段的默认值与存储行为见 [运行历史与诊断](/guide/webui#运行历史与诊断)。

## AWA 任务

```yaml
awaCookie: ''
awaHost: 'www.alienwarearena.com'
awaQuests:
  - getStarted
  - dailyQuest
  # - battlePass
  - timeOnSite
  # - watchTwitch
  # - steamQuest
joinSteamCommunityEvent: true
autoSyncSteamCommunityEvent: false
```

从 `awaQuests` 中删除或注释不需要的任务。添加 `battlePass` 可自动领取当前 Battle Pass 中可领取的奖励；该功能默认关闭。`awaCookie` 可以手动填写，也可以通过浏览器用户脚本同步。

`awaHost` 只填写主机名（可带端口），不要添加 `https://` 或路径。旧版任务使用 `dailyQuestOld`，由 `awaDailyQuestType` 选择 `click`、`visitLink`、`openLink`、`changeBorder`、`changeAvatar`、`viewNews`、`sharePost`、`replyPost`；该列表不控制新版 `dailyQuest`。

## Twitch 与 Steam

```yaml
twitchCookie: ''
steamUse: 'ASF'
asfProtocol: 'http'
asfHost: '127.0.0.1'
asfPort: 1242
asfPassword: ''
asfBotname: ''
```

启用 `watchTwitch` 时，`twitchCookie` 必须包含非空的 `unique_id` 和 `auth-token`。启用 `steamQuest` 时，必须配置 `steamUse: ASF`、有效的 ASF Host、端口和 Botname，并确保 ASF IPC 可从 AWA-Helper 所在环境访问。

## 代理

```yaml
proxy:
  enable:
    - github
    - twitch
    - awa
  protocol: 'http'
  host: '127.0.0.1'
  port: 1080
  username: ''
  password: ''
```

`enable` 可按服务选择 `github`、`twitch`、`awa`、`asf` 或 `pusher`。AWA 上的 Steam 任务接口使用 `awa`，ASF IPC 使用 `asf`。旧配置中的 `steam` 暂时兼容但已弃用。协议支持 `http`、`https`、`socks4` 和 `socks5`。

无需代理时设置 `proxy.enable: []`。发行示例启用了本机 `1080` 端口代理，应按实际环境修改。

## 消息推送

```yaml
pusher:
  enable: false
  platform: GoCqhttp
  key:
    token: '******'
    baseUrl: 'http://127.0.0.1:5700'
    user_id: '******'
```

不同平台所需字段不同，具体参数请参考 [all-pusher-api](https://github.com/HCLonely/all-pusher-api)。不要把包含 Cookie、密钥或推送令牌的 `config.yml` 提交到版本库。

启用时必须提供非空的 `platform` 和非空对象 `key`；可通过对象 `pusher.options` 传入平台附加选项。
DailyQuest 结果按每日任务、在线任务、Steam、社区活动、日历奖励和 Battle Pass 分组。一次运行中多次检查同一期 Battle Pass 时，推送会合并已确认领取的奖励名称，保留尚未成功的领取记录。同一奖励重试成功后只显示一次。推送使用纯文本格式。

### Steam 社区活动游戏信息

在主界面的 **DailyQuest 控制 → Steam 社区活动** 中点击“添加游戏”，可设置多个游戏。每行填写游戏 ID（必填）、名称和可选活动路径；路径是活动 URL 最后一段，例如 `aniimo-community-event`。无法通过页面 Steam 链接或横幅游戏名自动匹配时，应填写路径。支持删除条目，游戏 ID 和活动路径不能重复。

点击“保存游戏信息”后，数据保存在当前 `config.yml` 同目录的 `community-event.json`，不会写入 YAML 配置。服务器为手动保存的每个游戏记录 `updateTime`。新版结构如下，旧版单游戏对象和远程游戏数组仍兼容：

```json
{
  "sourceUrl": "github",
  "games": [
    { "gameId": "230410", "gameName": "Warframe", "eventPath": "warframe-community-event-7", "updateTime": "2026-09-26T00:00:00Z" },
    { "gameId": "4126040", "gameName": "Aniimo", "eventPath": "aniimo-community-event", "updateTime": "2026-09-26T00:00:00Z" }
  ]
}
```

“远程来源”内置 `github`、`https://gh-proxy.org/`、`https://cdn.gh-proxy.org/`、`https://axisnow.gh-proxy.org/`，默认 GitHub。GitHub 地址为 `https://github.com/HCLonely/AWA-Helper/raw/refs/heads/main/community-event.json`，代理前缀直接拼接该地址。“从远程同步”会保存匹配进行中活动的游戏，保留远程更新时间以及其他仍有效的本地游戏；失败时保留已有数据。

- `updateTime` 与运行机器当前时间相差超过 15 天（15 × 24 小时）时，该条游戏信息过期；恰好 15 天仍有效。
- 启用 `joinSteamCommunityEvent` 后，程序仅从 `/control-center` 中的 `LIVE` 活动横幅发现活动，分别检查进度和加入状态。
- `autoSyncSteamCommunityEvent` 默认关闭。设为 `true` 后，程序逐一匹配进行中的活动。只要有未完成的活动缺少有效游戏信息，就会向所选来源请求补充，每轮最多一次，并保留有效的本地条目。关闭时仍可点击“从远程同步”手动获取。
- 无法匹配的活动会提示填写信息。
- 已完成、已结束、未成功加入的活动不参与挂时长。等待前通过 ASF `getOwnedGames` 检查游戏拥有状态，未拥有的社区游戏会跳过，本次运行后续刷新也不会重新等待这些游戏。
- 所有可执行社区活动与普通 Steam 任务的游戏 ID 合并去重后，只调用一次 ASF 开始挂时长；等待全部已启动任务完成后统一停止。

#### 远程多活动 JSON 格式

远程来源推荐返回以下结构，不需要 `sourceUrl`；该字段由本地配置选择下载来源。示例日期仅用于说明，实际数据应使用当前有效的更新时间。

```json
{
  "games": [
    {
      "gameId": "230410",
      "gameName": "Warframe",
      "eventPath": "warframe-community-event-7",
      "updateTime": "2026-09-26T00:00:00Z"
    },
    {
      "gameId": "4126040",
      "gameName": "Aniimo",
      "eventPath": "aniimo-community-event",
      "updateTime": "2026-09-26T00:00:00Z"
    }
  ]
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `games` | 是（推荐格式） | 游戏信息数组；也兼容直接返回数组或旧版单游戏对象 |
| `gameId` | 是 | Steam 游戏 ID，推荐使用字符串，必须为正整数 |
| `gameName` | 否 | 展示名称；无 Steam 链接且未指定路径时，也用于匹配横幅游戏名 |
| `eventPath` | 否，建议填写 | 活动 URL 最后一段，不含域名、斜杠、查询参数或锚点；只接受小写字母、数字和连字符 |
| `updateTime` | 是 | ISO 8601 日期时间，与运行机器当前时间相差不得超过 15 天（15 × 24 小时） |

每个游戏可有独立的 `updateTime`；也支持在顶层设置公共 `updateTime`，未单独填写的条目会继承它。过期条目不会参与挂时长。建议明确填写 `eventPath`，尤其是显示名称使用中文或别名、与 AWA 横幅游戏名不一致时。

ASF 的游戏列表在每次 Steam 任务启动时确定；运行期间新增或更换游戏后，请重新启动每日任务。为满足单次启动调用要求，程序不会在某个活动完成时单独重新调用 ASF，其他活动仍继续挂时长，全部已启动任务完成后统一停止。
