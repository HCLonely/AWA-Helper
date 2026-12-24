/**
 * @file src/client/AWA/APIs/content/getNewsPostIds.ts
 * @description 按 AWA 新闻列表的筛选条件获取指定页的帖子 ID 和原始相对链接。
 */
import type { AWAContext } from '../../AWAContext';
import { AWAError } from '../../AWAError';

/** 只接受站内相对路径，保留板块、标题和查询参数。 */
export const isNewsPath = (value: unknown): value is string => typeof value === 'string' && /^\/(?!\/)[^\s\\]+$/.test(value);

const getNewsItems = async (context: AWAContext, page: number) => {
  const url = new URL(`https://na.alienwarearena.com/esi/featured-tile-data/News/${page}`);
  for (const filter of ['29', '57', '58', '30', '53', '26']) {
    url.searchParams.append('filters[]', filter);
  }
  url.searchParams.set('excludeIds', '2176247,2176934,2176710');
  const response = await context.request<{
    data?: Array<{ id?: unknown; contentType?: string; url?: unknown }>
  }>({
    url: url.href,
    method: 'GET'
  });
  const items = response.data?.data;
  if (!Array.isArray(items)) {
    throw new AWAError('getNewsPosts', `Invalid news list on page ${page}`);
  }
  return items.filter((item) => {
    const id = item?.id;
    return (typeof id === 'number' || typeof id === 'string') && /^[1-9]\d*$/.test(String(id)) &&
      (!item.contentType || item.contentType === 'News');
  });
};

export const getNewsPostIds = async (context: AWAContext, page: number): Promise<string[]> => {
  const items = await getNewsItems(context, page);
  return [...new Set(items.map((item) => String(item.id)))];
};

/** 按列表顺序保留每个帖子第一次出现的有效链接。 */
export const getNewsPosts = async (context: AWAContext, page: number): Promise<Map<string, string>> => {
  const items = await getNewsItems(context, page);
  const posts = new Map<string, string>();
  for (const item of items) {
    const id = String(item.id);
    if (isNewsPath(item.url) && !posts.has(id)) {
      posts.set(id, item.url);
    }
  }
  if (items.length && !posts.size) {
    throw new AWAError('getNewsPosts', `No valid news links on page ${page}`);
  }
  return posts;
};
