/** 获取新闻帖子 ID 或带有完整相对路径的新闻列表。 */
import type { AWAContext } from '../../AWAContext';
import { getFeaturedItems, getFeaturedPosts } from './getFeaturedPosts';

export { isFeaturedPostPath as isNewsPath } from './getFeaturedPosts';

export const getNewsPostIds = async (context: AWAContext, page: number): Promise<string[]> => {
  const items = await getFeaturedItems(context, 'News', page);
  return [...new Set(items.map((item) => String(item.id)))];
};

export const getNewsPosts = (context: AWAContext, page: number) => getFeaturedPosts(context, 'News', page);
