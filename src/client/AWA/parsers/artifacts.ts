/**
 * @file src/client/AWA/parsers/artifacts.ts
 * @description 解析 AWA 已装备遗物及其 Twitch ARP 加成信息。
 */
import { load } from 'cheerio';
import { PlatformError } from '../../shared/PlatformError';

export interface EquippedArtifact {
  id: number;
  perkTextShort: string
}

/**
 * 解析已装备遗物。
 * @param html - 待解析的 HTML 文本，类型为 `string`。
 * @returns `EquippedArtifact[]`，parseEquippedArtifacts 收集或筛选得到的数据列表。
 */
export const parseEquippedArtifacts = (html: string): EquippedArtifact[] => {
  const json = `{${html.match(/artifactsData.*?=.*?{(.+?)};/m)?.[1] || ''}}`;
  try {
    const active = (JSON.parse(json) as {
      userActiveArtifacts?: Record<string, EquippedArtifact>
    }).userActiveArtifacts;
    return active ? Object.values(active) : [];
  } catch (_error) {
    return [];
  }
};

/** 仅累计当前生效的效果。未知的 Twitch 描述不能当作零加成。 */
const sumTwitchPerks = (descriptions: string[]): number => {
  let total = 0;
  for (const text of descriptions) {
    const description = text.replace(/\s+/g, ' ').trim();
    if (!description) {
      throw new PlatformError('awa', 'parseTwitchArtifactBonus', 'Empty active artifact perk', true);
    }
    if (!/\btwitch\b/i.test(description)) {
      continue;
    }
    const amount = description.match(/\btwitch quests? by \+?(\d+(?:\.\d+)?)(?=\.?(?:\s|$))/i)?.[1];
    if (!amount || !Number.isFinite(Number(amount))) {
      throw new PlatformError('awa', 'parseTwitchArtifactBonus', 'Unrecognized Twitch artifact perk', true);
    }
    total += Number(amount);
  }
  return total;
};

/** 优先读取 Active Perks，旧页面才通过卸下按钮识别已装备卡片，避免两处重复计入。 */
export const parseTwitchArtifactBonus = (html: string): number => {
  const $ = load(html);
  if ($('a.nav-link-login, form[action*="/login"]').length) {
    throw new PlatformError('awa', 'parseTwitchArtifactBonus', 'AWA cookie has expired', false, 602);
  }
  const active = $('.perk-title').filter((_, title) => /^active\s+perks\b/i.test($(title).text().trim())).first()
    .parent();
  const perks = active.find('.perk');
  if (perks.length) {
    return sumTwitchPerks(perks.toArray().map((perk) => $(perk).text()));
  }

  const equipped = $('.artifact-card-chaotic').has('button[onclick]');
  if (equipped.length) {
    return sumTwitchPerks(equipped.toArray().map((card) => $(card).find('a[data-description-perk]').attr('data-description-perk') || ''));
  }
  // 只有明确的空效果列表可以返回零；缺少页面结构或效果标签变化时让调用方重试。
  if (active.is('.perks') && active.children().length === 1 && active.text().trim() === active.find('.perk-title').text().trim()) {
    return 0;
  }
  throw new PlatformError('awa', 'parseTwitchArtifactBonus', 'Cannot identify active artifact perks', true);
};
