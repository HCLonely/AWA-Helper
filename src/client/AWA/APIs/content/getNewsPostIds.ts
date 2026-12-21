/**
 * @file src/client/AWA/APIs/content/getNewsPostIds.ts
 * @description 按 AWA 新闻列表的筛选条件获取指定页的帖子 ID。
 */
import type { AWAContext } from '../../AWAContext';
import { AWAError } from '../../AWAError';

export const getNewsPostIds = async (context: AWAContext, page: number): Promise<string[]> => {
  const url = new URL(`https://na.alienwarearena.com/esi/featured-tile-data/News/${page}`);
  for (const filter of ['29', '57', '58', '30', '53', '26']) {
    url.searchParams.append('filters[]', filter);
  }
  url.searchParams.set('excludeIds', '2176247,2176934,2176710');
  const response = await context.request<{
    data?: Array<{ id?: unknown; contentType?: string }>
  }>({
    url: url.href,
    method: 'GET'
  });
  const items = response.data?.data;
  if (!Array.isArray(items)) {
    throw new AWAError('getNewsPostIds', `Invalid news list on page ${page}`);
  }
  const ids = new Set<string>();
  for (const item of items) {
    const id = item?.id;
    if ((typeof id === 'number' || typeof id === 'string') && /^[1-9]\d*$/.test(String(id)) &&
      (!item.contentType || item.contentType === 'News')) {
      ids.add(String(id));
    }
  }
  return [...ids];
};
