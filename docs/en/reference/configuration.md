# Configuration

AWA-Helper uses YAML configuration. Copy the example from the program's runtime directory:

```bash
cp config/config.example.yml config/config.yml
```

YAML is indentation-sensitive. Use spaces, not tabs. For the complete and continuously updated list of fields, see [`config.example.yml`](https://github.com/HCLonely/AWA-Helper/blob/main/config.example.yml).

## Configuration Location and Validation

The program changes its working directory to the entry file's directory, then uses the first configuration found in this order:

1. `config.yml`
2. `config/config.yml`
3. If the runtime directory name ends in `dist` or `output`, the parent's `config.yml`, then the parent's `config/config.yml`.

For source builds, use `output/config/config.yml`. Check this precedence if you already have a root configuration, so you edit the active file. Startup and WebUI saves validate YAML and configuration fields; failed WebUI validation leaves the original file intact. See [WebUI and Logs](/en/guide/webui) for when saved or manually edited settings take effect.

## General Settings

```yaml
language: en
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

| Field | Description |
| --- | --- |
| `language` | Interface and log language; supports `zh` and `en` |
| `webUI.enable` | Enables the WebUI |
| `webUI.port` | WebUI listening port |
| `webUI.local` | Outside containers, `true` binds to `127.0.0.1`; the official container always binds to `0.0.0.0` |
| `timeout` | Per-run DailyQuest timeout in seconds; `0` disables the limit. A timeout stops that run while persistent Manager stays running |
| `logsExpire` | Log retention in days; `0` disables the limit |
| `logsMaxMB` | Total log storage budget, default `512` MiB; `0` disables the budget. Today's logs and files being written are retained |
| `debug.http` | Default `false`; logs HTTP addresses, status codes, and duration, excluding headers, bodies, and URL query parameters |
| `TLSRejectUnauthorized` | Enables TLS certificate verification |
| `autoUpdate` | Downloads and verifies updates at startup and installs them after exit. Disabled by default and ignored by the official Docker image and installer-managed Linux services |

`logsExpire` and `logsMaxMB` work independently; setting one to `0` does not disable the other. Maintenance runs at startup and hourly, removing older logs first. Retaining today's logs and active files means storage may temporarily exceed the budget.

For HTTPS, set both `webUI.ssl.key` and `webUI.ssl.cert`; certificate paths are relative to the active `config.yml` directory. `UA` sets the browser User-Agent used for requests.

## Manager Scheduling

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

- `secret` is the Manager API secret. When left empty, it is generated on first launch. A value shorter than 16 characters produces a security warning but is still accepted.
- `dailyQuest.cron` accepts five fields (minute, hour, day, month, weekday) or six fields (with seconds first). An empty string disables scheduled DailyQuest runs; also remove any legacy `managerServer.cron` / `corn` to prevent fallback to the old schedule. Schedules use `manager.timezone`, falling back to the system timezone when empty or omitted.
- `achievement.enable` controls scheduling. Set `achievement.targets` on the [WebUI home page](/en/guide/webui#choose-automatic-achievements) to select achievements for manual and scheduled runs. Omitting it enables the four defaults shown above. Set it to `[]` to turn all off. Other choices are `border25`, `twitchHive`, `twitchNexus`, `readNews`, `watchVideos`, and `enterGameVault`.
  - `readNews` targets `Read 1000 News Articles` and `watchVideos` targets `Watch 1000 Videos`. Both start with pages 35 and 34, then move to pages 33 and 32, and so on.
  - News and video tasks can run together. Each saves progress separately per account. After a restart or a change of date, the next run finishes the unread posts in the current batch first. Each visits up to two pages and 30 posts per local calendar day, waiting 1–3 minutes between posts. Schedule the job once a day and allow about 90 minutes.
  - The task skips a post if it returns HTTP 404 or 410 or if a missing link in an older progress file cannot be recovered from the original pages. If the site rejects a view, the task retries once on the next run. A second rejection skips the post. The progress file records skipped IDs in `skippedIds` and excludes them from the viewed count. Cancellation, rate limits, and network errors preserve the current position.
  - After finishing page 1, each task stops and checks its achievement again. If it is still incomplete, the task logs a warning and sends a one-time notification when `pusher.enable` is on. Failed notifications are retried on the next achievement run.
  - `enterGameVault` targets `Enter Game-Vault 24 times`. It visits [Game-Vault](https://na.alienwarearena.com/marketplace/game-vault) up to 30 times a day, sending a heartbeat for that page after each visit and waiting 1–3 minutes at random between visits. It saves progress per account and resumes if restarted the same day.
  - Only days with 30 visits and 30 successful heartbeats count. After four such days, which need not be consecutive, the program checks the achievement again. If it is still incomplete, the program turns off `enterGameVault` and sends an alert when `pusher.enable` is on. Turning it back on resets the current account’s local visit count, day count, and pending wait on the next run. You can start again the same day.
- `artifacts` accepts multiple artifact ID and switch-time configurations. Each `ids` array must contain exactly three distinct positive integers. Allow at least 24 hours between two artifact changes.

For example, `3 30 14,21 * * *` runs every day at `14:30:03` and `21:30:03`; `0 14 * * *` means `14:00:00` daily. Each scheduled trigger stops the same job before starting a new run. Choose intervals and `timeout` based on actual runtime to avoid restarting unfinished tasks.

## AWA Tasks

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
```

Remove or comment out tasks in `awaQuests` that you do not need. Add `battlePass` to claim currently available Battle Pass rewards automatically; it is disabled by default. You can enter `awaCookie` manually or synchronize it using the browser userscript.

`awaHost` accepts a hostname with an optional port, without `https://` or a path. Legacy tasks use `dailyQuestOld`; `awaDailyQuestType` selects `click`, `visitLink`, `openLink`, `changeBorder`, `changeAvatar`, `viewNews`, `sharePost`, and `replyPost`. This list does not control the newer `dailyQuest` task.

## Twitch and Steam

```yaml
twitchCookie: ''
steamUse: 'ASF'
asfProtocol: 'http'
asfHost: '127.0.0.1'
asfPort: 1242
asfPassword: ''
asfBotname: ''
```

When `watchTwitch` is enabled, `twitchCookie` must contain non-empty `unique_id` and `auth-token` fields. When `steamQuest` is enabled, configure `steamUse: ASF`, a valid ASF host, port, and bot name, and ensure that ASF IPC is reachable from the AWA-Helper environment.

## Proxy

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

`enable` accepts individual services: `github`, `twitch`, `awa`, `asf`, or `pusher`. Steam quest endpoints on AWA use `awa`, while ASF IPC uses `asf`. The legacy `steam` target remains temporarily compatible but is deprecated. Supported protocols are `http`, `https`, `socks4`, and `socks5`.

Set `proxy.enable: []` if no proxy is needed. The release example enables a local proxy on port `1080`; adjust it for your environment.

## Notifications

```yaml
pusher:
  enable: false
  platform: GoCqhttp
  key:
    token: '******'
    baseUrl: 'http://127.0.0.1:5700'
    user_id: '******'
```

Required fields vary by platform. See [all-pusher-api](https://github.com/HCLonely/all-pusher-api) for details. Never commit a `config.yml` containing cookies, secrets, or notification tokens to version control.

When enabled, `platform` must be non-empty and `key` must be a non-empty object. Use the optional `pusher.options` object for additional platform options.
DailyQuest reports group daily quests, online tasks, Steam, community events, calendar rewards, and Battle Pass results, including ARP and claim progress. The report combines verified rewards across all checks of the same Battle Pass in a run. A successful retry replaces the earlier failure, and each reward appears once. Notifications use plain text.

See [Run history and diagnostics](/en/guide/webui#run-history-and-diagnostics) for timezone selection and history storage.

### Steam CommunityEvent game data

Under **DailyQuest Control → Steam CommunityEvent**, click **Add game** to configure multiple games. Each row contains a required Steam game ID, an optional name, and an optional event path (the last URL segment, such as `aniimo-community-event`). Supply a path when the Steam link or banner title cannot identify the game. Rows can be removed; duplicate IDs and paths are rejected.

**Save game data** stores `{sourceUrl, games: [{gameId, gameName, eventPath, updateTime}]}` in `community-event.json` beside the active `config.yml`, without modifying YAML configuration. The server timestamps manual saves. Legacy single-game objects and remote arrays remain supported.

Remote sources are `github` (default), `https://gh-proxy.org/`, `https://cdn.gh-proxy.org/`, and `https://axisnow.gh-proxy.org/`. GitHub uses `https://github.com/HCLonely/AWA-Helper/raw/refs/heads/main/community-event.json`; proxy prefixes are prepended to that URL. **Sync from remote** saves games matching ongoing events, preserving remote timestamps and other valid local entries. Failed synchronization preserves saved data.

- Each game's ISO 8601 `updateTime` expires when its absolute difference from the runtime machine's current time exceeds 15 days (15 × 24 hours); exactly 15 days is still valid.
- With `joinSteamCommunityEvent` enabled, events are discovered exclusively from `LIVE` banners in `/control-center`, and progress and joining are handled separately for each event.
- `autoSyncSteamCommunityEvent` defaults to `false`, including when omitted. When enabled, each refresh checks all unfinished active events. If any event lacks valid game data, the program fetches the selected source once for that refresh and keeps valid local entries.
- Manual **Sync from remote** remains available when disabled.
- Unmatched events request configuration. Completed, closed, and unjoined events are excluded from playback. Before waiting, ASF `getOwnedGames` checks ownership; unowned community games are skipped and remain excluded after refreshes during the current run.
- All eligible community games and ordinary Steam quests are deduplicated into one ASF play request and stopped together when all started tasks finish.

#### Remote JSON for Multiple Events

The recommended remote response is shown below. It does not need `sourceUrl`, which selects the download source locally. The example timestamps are illustrative; publish data with a timestamp within 15 days of the current time.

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

| Field | Required | Meaning |
| --- | --- | --- |
| `games` | Yes in the recommended format | Game entries; a top-level array and legacy single-game object also remain supported |
| `gameId` | Yes | Positive integer Steam game ID, preferably a string |
| `gameName` | No | Display name; also matches the banner game name when there is no Steam link or explicit path |
| `eventPath` | No, recommended | Last segment of the event URL, without domain, slashes, query or fragment; lowercase letters, digits and hyphens only |
| `updateTime` | Yes | ISO 8601 timestamp whose absolute difference from the runtime machine's current time does not exceed 15 days (15 × 24 hours) |

Each game may have its own `updateTime`. A shared top-level `updateTime` is also supported and inherited by entries without one. Expired entries are excluded from playback. Supply `eventPath` when using translated names or aliases that differ from the AWA banner title.

ASF's game list is determined when each Steam task starts. Restart the daily task after adding or changing games during a run. To keep one play request per run, completing one event does not trigger another ASF play call; other events continue, and playback stops together when all started tasks finish.
