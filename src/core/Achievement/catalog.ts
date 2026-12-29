/** 配置使用固定键，匹配 AWA 时使用站点上的英文描述。首页按此顺序展示。 */
export const achievementCatalog = {
  borderWeekly: 'Change your border once a day for a week',
  borderMonthly: 'Change your border once a month for a year',
  avatarWeekly: 'Change your avatar items every day for a week',
  avatarMonthly: 'Change your avatar once a month for 1 year',
  twitchHive: 'Watch 1000 Hours of Twitch.tv on Hive channels',
  twitchNexus: 'Watch 1000 Hours of Twitch.tv on Nexus channels',
  border25: 'Use 25 different borders',
  readNews: 'Read 1000 News Articles',
  watchVideos: 'Watch 1000 Videos',
  enterGameVault: 'Enter Game-Vault 24 times'
} as const;

export type AchievementTarget = keyof typeof achievementCatalog;
/** 对应成就页的顶层分类。Level Up 中的 Borders 只有日历奖励，与换边框无关。 */
export const achievementTabs: Record<typeof achievementCatalog[AchievementTarget], string> = {
  [achievementCatalog.borderWeekly]: 'Avatar',
  [achievementCatalog.borderMonthly]: 'Avatar',
  [achievementCatalog.avatarWeekly]: 'Avatar',
  [achievementCatalog.avatarMonthly]: 'Avatar',
  [achievementCatalog.border25]: 'Avatar',
  [achievementCatalog.readNews]: 'AWA Perks',
  [achievementCatalog.watchVideos]: 'AWA Perks',
  [achievementCatalog.enterGameVault]: 'AWA Perks',
  [achievementCatalog.twitchHive]: 'Connections',
  [achievementCatalog.twitchNexus]: 'Connections'
};

export const defaultAchievementTargets: readonly AchievementTarget[] = ['borderWeekly', 'borderMonthly', 'avatarWeekly', 'avatarMonthly'];

/** 空数组表示主动关闭全部成就，只有未设置时才使用默认选择。 */
export const isAchievementSelection = (value: unknown): value is AchievementTarget[] => Array.isArray(value) &&
  value.every((key) => typeof key === 'string' && Object.hasOwn(achievementCatalog, key)) &&
  new Set(value).size === value.length;
