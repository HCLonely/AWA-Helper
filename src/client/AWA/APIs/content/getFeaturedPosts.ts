/**
 * @file src/client/AWA/APIs/content/getFeaturedPosts.ts
 * @description 按 AWA 新闻和视频各自的筛选条件获取帖子 ID 与原始相对链接。
 */
import type { AWAContext } from '../../AWAContext';
import { AWAError } from '../../AWAError';

/** 只接受站内相对路径，保留板块、标题和查询参数。 */
export const isFeaturedPostPath = (value: unknown): value is string => typeof value === 'string' && /^\/(?!\/)[^\s\\]+$/.test(value);

const filters = {
  News: ['29', '57', '58', '30', '53', '26'],
  Video: ['35', '36', '37', '38', '39', '50', '51', '52', '56']
};
export type FeaturedType = keyof typeof filters;

export const getFeaturedItems = async (context: AWAContext, type: FeaturedType, page: number) => {
  const url = new URL(`https://na.alienwarearena.com/esi/featured-tile-data/${type}/${page}`);
  for (const filter of filters[type]) {
    url.searchParams.append('filters[]', filter);
  }
  if (type === 'News') {
    url.searchParams.set('excludeIds', '2176247,2176934,2176710');
  }
  const response = await context.request<{
    data?: Array<{ id?: unknown; contentType?: string; url?: unknown }>
  }>({
    url: url.href,
    method: 'GET'
  });
  const items = response.data?.data;
  if (!Array.isArray(items)) {
    throw new AWAError('getFeaturedPosts', `Invalid ${type} list on page ${page}`);
  }
  return items.filter((item) => {
    const id = item?.id;
    return (typeof id === 'number' || typeof id === 'string') && /^[1-9]\d*$/.test(String(id)) &&
      (!item.contentType || item.contentType === type);
  });
};

/** 按列表顺序保留每个帖子第一次出现的有效链接。 */
export const getFeaturedPosts = async (context: AWAContext, type: FeaturedType, page: number): Promise<Map<string, string>> => {
  const items = await getFeaturedItems(context, type, page);
  const posts = new Map<string, string>();
  for (const item of items) {
    const id = String(item.id);
    if (isFeaturedPostPath(item.url) && !posts.has(id)) {
      posts.set(id, item.url);
    }
  }
  if (items.length && !posts.size) {
    throw new AWAError('getFeaturedPosts', `No valid ${type} links on page ${page}`);
  }
  return posts;
};
