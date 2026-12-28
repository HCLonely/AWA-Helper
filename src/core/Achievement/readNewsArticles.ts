/** 从第 35 页开始倒序浏览新闻，继续使用原有的新闻阅读进度。 */
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { browseFeaturedPosts } from './browseFeaturedPosts';
import { achievementCatalog } from './catalog';

export const readNewsArticles = (awa: AWAApiClient, directory: string, signal?: AbortSignal) => browseFeaturedPosts(awa, directory, {
  type: 'News',
  achievement: achievementCatalog.readNews,
  getPosts: awa.content.getNewsPosts
}, signal);
