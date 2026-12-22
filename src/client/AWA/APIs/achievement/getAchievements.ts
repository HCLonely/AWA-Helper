/**
 * @file src/client/AWA/APIs/achievement/getAchievements.ts
 * @description 请求并解析当前 AWA 账户的成就收藏数据。
 */
import { AWAContext } from '../../AWAContext';
import { AWAError } from '../../AWAError';
import type { Achievement } from '../../../../types/achievement';
import { parseAchievementCollection } from '../../parsers';

/**
 * 获取成就列表。
 * @param context - 发起远程请求及保存会话状态所需的客户端上下文，类型为 `AWAContext`。
 * @returns 当前页面的成就及可确认的分类。
 */
export const getAchievementCollection = async (context: AWAContext) => {
  if (!context.username) {
    throw new AWAError('getAchievements', 'AWA username is not initialized');
  }
  const options: myAxiosConfig = {
    url: `${context.baseURL}/member/${context.username}/achievements`,
    method: 'GET',
    headers: context.headers
  };
  if (context.httpsAgent) {
    options.httpsAgent = context.httpsAgent;
  }
  const response = await context.request<string>(options);
  return parseAchievementCollection(response.data);
};

export const getAchievements = async (context: AWAContext): Promise<Achievement[]> => (await getAchievementCollection(context)).achievements;
