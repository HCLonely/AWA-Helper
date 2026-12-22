/**
 * @file src/client/AWA/parsers/achievements.ts
 * @description 解析 AWA 成就收藏页面中的成就名称、描述和完成状态。
 */
import { load } from 'cheerio';
import type { Achievement } from '../../../types/achievement';

/** 只在分类导航和内容区相互对应时提供分类信息，避免将异常响应当作隐藏分类。 */
export const parseAchievementCollection = (html: string) => {
  const $ = load(html);
  const achievements: Achievement[] = [];
  const panels = $('.achievement-cards-collection-tab');
  const links = $('.achievement-tabs .nav-link[data-bs-toggle="tab"]');
  const visibleTabs = new Set<string>();
  panels.each((_, container) => {
    const id = $(container).attr('id');
    const tab = $(container).attr('aria-labelledby');
    // 数字编号随账号变化，使用分类名称，并核对导航指向的面板。
    const label = links.filter((_, link) => $(link).attr('href') === `#${id}`).text().trim();
    if (id && label && tab === `${label.replace(/\s/g, '')}-tab`) {
      visibleTabs.add(label);
    }
    $(container).find('.stack-title').each((__, header) => {
      const category = $(header).text().trim() || 'Unknown';
      $(header).next().find('.achievement-card')
        .each((index, card) => {
          const description = $(card).find('.achievement-description-text').text()
            .trim();
          if (!description || description === 'Not Earned Yet') {
            return;
          }
          achievements.push({
            id: `${category}-${index}`,
            name: `${category} ${index + 1}`,
            completed: !$(card).hasClass('unachieved'),
            description
          });
        });
    });
  });
  const hasValidTabs = achievements.length > 0 && links.length === panels.length && visibleTabs.size === panels.length;
  return {
    achievements,
    visibleTabs: hasValidTabs ? visibleTabs : undefined
  };
};

export const parseAchievements = (html: string): Achievement[] => parseAchievementCollection(html).achievements;
