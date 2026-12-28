/** 从第 35 页开始倒序浏览视频，处理完第 1 页后复查视频成就。 */
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { browseFeaturedPosts } from './browseFeaturedPosts';
import { achievementCatalog } from './catalog';

export const watchVideos = (awa: AWAApiClient, directory: string, signal?: AbortSignal) => browseFeaturedPosts(awa, directory, {
  type: 'Video',
  achievement: achievementCatalog.watchVideos,
  getPosts: awa.content.getVideoPosts
}, signal);
