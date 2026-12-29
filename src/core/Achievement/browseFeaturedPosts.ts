/**
 * @file src/core/Achievement/browseFeaturedPosts.ts
 * @description 新闻和视频成就共用倒序分页及浏览流程，按账号和内容类型分别保存进度。
 */
import * as fs from 'fs';
import * as path from 'path';
import dayjs from 'dayjs';
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { AWAError } from '../../client/AWA/AWAError';
import { isFeaturedPostPath, type FeaturedType } from '../../client/AWA/APIs/content/getFeaturedPosts';
import { Logger, push, random, safeErrorMessage, sleep, time } from '../../tools';
import { saveProgress } from './saveProgress';
import type { TaskOutcome } from '../TaskOutcome';

interface FeaturedTask {
  type: FeaturedType;
  achievement: string;
  getPosts: (page: number) => Promise<Map<string, string>>;
}

const firstPage = 35;
const pagesPerDay = 2;
const postsPerPage = 15;

interface PostProgress {
  date: string;
  /** 0 表示已取到第 1 页，仍须完成队列中的浏览记录。 */
  nextPage: number;
  pagesFetched: number;
  ids: string[];
  /** 只缓存列表返回的相对链接，续读时使用当前会话的站点地址。 */
  urls: Record<string, string>;
  viewed: number;
  /** 只重试当前未读帖子的首次上报拒绝，跨日和重启后仍有效。 */
  retryId?: string;
  /** 已确认失效或重试后仍被拒的帖子，单独记录，不增加已读数。 */
  skippedIds?: string[];
  nextViewAt: number;
  notified?: boolean;
}

const isPostId = (id: unknown): id is string => typeof id === 'string' && /^[1-9]\d*$/.test(id);

/** 页码在抓取时已前移。未读完的批次跨日继续，读完后才切换批次，末页保留推送状态。 */
const loadProgress = (file: string, date: string): PostProgress => {
  const saved: PostProgress | undefined = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
  if (saved !== undefined) {
    if (!saved || typeof saved.date !== 'string' ||
      !Number.isInteger(saved.nextPage) || saved.nextPage < 0 || saved.nextPage > firstPage ||
      !Number.isInteger(saved.pagesFetched) || saved.pagesFetched < 0 || saved.pagesFetched > pagesPerDay ||
      !Array.isArray(saved.ids) || saved.ids.length > saved.pagesFetched * postsPerPage ||
      !saved.ids.every(isPostId) ||
      (saved.skippedIds !== undefined && (!Array.isArray(saved.skippedIds) ||
        saved.skippedIds.length > firstPage * postsPerPage || !saved.skippedIds.every(isPostId))) ||
      (saved.urls !== undefined && (!saved.urls || typeof saved.urls !== 'object' ||
        Array.isArray(saved.urls) || !Object.values(saved.urls).every(isFeaturedPostPath))) ||
      !Number.isInteger(saved.viewed) || saved.viewed < 0 || saved.viewed > saved.ids.length ||
      (saved.retryId !== undefined && saved.retryId !== saved.ids[saved.viewed]) ||
      !Number.isSafeInteger(saved.nextViewAt) ||
      (saved.notified !== undefined && typeof saved.notified !== 'boolean')) {
      throw new Error('Invalid post achievement progress');
    }
    if (saved.nextPage === 0 || saved.date === date || saved.viewed < saved.ids.length) {
      saved.date = date;
      saved.urls ??= {};
      return saved;
    }
  }
  return {
    date,
    nextPage: saved?.nextPage ?? firstPage,
    pagesFetched: 0,
    ids: [],
    urls: {},
    viewed: 0,
    skippedIds: saved?.skippedIds,
    nextViewAt: saved?.nextViewAt ?? 0
  };
};

/** 仅帖子本身的 404/410 确认链接失效。限流、网络错误和公共心跳接口异常均保留原位。 */
const missingPost = (error: unknown): null => {
  if (error instanceof AWAError && (error.statusCode === 404 || error.statusCode === 410)) {
    return null;
  }
  throw error;
};

const viewPost = async (
  content: AWAApiClient['content'], quests: AWAApiClient['quests'],
  id: string, link: string, signal?: AbortSignal
): Promise<'viewed' | 'unavailable' | 'rejected'> => {
  const page = await content.openPage(link).catch(missingPost);
  signal?.throwIfAborted();
  if (page === null) {
    return 'unavailable';
  }
  const track = await quests.sendTimeOnSite(link);
  signal?.throwIfAborted();
  if (!track.ok) {
    throw new Error(`sendTimeOnSite(${id}): ${track.state}`);
  }
  const result = await content.recordPostView(id, link).catch(missingPost);
  if (result?.ok) {
    return 'viewed';
  }
  signal?.throwIfAborted();
  return result === null ? 'unavailable' : 'rejected';
};

/** 末页没有待重试的帖子后再复查，以服务端成就状态为准。 */
const checkFinalAchievement = async (awa: AWAApiClient, file: string, progress: PostProgress, task: FeaturedTask, signal?: AbortSignal): Promise<TaskOutcome> => {
  if (progress.notified) {
    return {
      status: 'skipped'
    };
  }
  signal?.throwIfAborted();
  const achievements = await awa.achievement.getAll();
  signal?.throwIfAborted();
  const achievement = achievements.find((item) => item.description === task.achievement);
  if (!achievement) {
    throw new Error(`Unable to verify ${task.achievement}`);
  }
  if (achievement.completed) {
    return {
      status: 'completed'
    };
  }
  const message = progress.skippedIds?.length
    ? __('achievementPostsExhaustedWithSkips', task.achievement, String(progress.skippedIds.length))
    : __(`achievement${task.type}Exhausted`, task.achievement);
  new Logger(`${time()}${message}`);
  const account = awa.context.username || awa.context.userId;
  if (await push(`👤${__('pushUser')}: ${account}\n\n⚠️${message}`)) {
    progress.notified = true;
    await saveProgress(file, progress);
  }
  return {
    status: 'partial',
    message
  };
};

/** 使用已验证的 AWA 账号区分进度。每页获取后和每次浏览后均原子保存。 */
export const browseFeaturedPosts = async (awa: AWAApiClient, directory: string, task: FeaturedTask, signal?: AbortSignal): Promise<TaskOutcome> => {
  try {
    const {
      userId
    } = awa.context;
    if (!userId || !/^\d+$/.test(userId)) {
      throw new Error('AWA user ID is not initialized');
    }
    const file = path.join(directory, `${task.type.toLowerCase()}-${userId}.json`);
    const today = () => dayjs().format('YYYY-MM-DD');
    const progress = loadProgress(file, today());
    const {
      content, quests
    } = awa;
    // 旧进度只有 ID。按原页码补查未读帖子的链接，不改变阅读顺序、页码和计数。
    const missing = new Set(progress.ids.slice(progress.viewed).filter((id) => !progress.urls[id]));
    if (missing.size) {
      for (let page = progress.nextPage + progress.pagesFetched; page > progress.nextPage && missing.size; page--) {
        signal?.throwIfAborted();
        const posts = await task.getPosts(page);
        for (const [id, url] of posts) {
          if (missing.delete(id)) {
            progress.urls[id] = url;
          }
        }
      }
      await saveProgress(file, progress);
    }
    while (progress.nextPage > 0 && progress.pagesFetched < pagesPerDay) {
      if (signal?.aborted || today() !== progress.date) {
        return {
          status: signal?.aborted ? 'cancelled' : 'partial'
        };
      }
      const page = progress.nextPage;
      const posts = await task.getPosts(page);
      if (page === 1 && !posts.size) {
        throw new Error(`No ${task.type} posts found on page 1`);
      }
      for (const [id, url] of [...posts].slice(0, postsPerPage)) {
        if (progress.skippedIds?.includes(id)) {
          continue;
        }
        if (!progress.ids.includes(id)) {
          progress.ids.push(id);
        }
        progress.urls[id] ??= url;
      }
      progress.pagesFetched++;
      progress.nextPage = page - 1;
      await saveProgress(file, progress);
      new Logger(`${time()}${__(`achievement${task.type}Page`, String(page), String(progress.ids.length))}`);
    }
    if (progress.nextPage > 0 && progress.viewed === progress.ids.length) {
      return {
        status: progress.viewed ? 'skipped' : 'failed'
      };
    }

    while (progress.viewed < progress.ids.length) {
      // 第一次立即浏览，后续等待到上一次请求结束后随机选定的时间。
      const remaining = (progress.nextViewAt - Date.now()) / 1000;
      if ((remaining > 0 && !await sleep(remaining, signal)) || signal?.aborted) {
        return {
          status: 'cancelled'
        };
      }
      if (today() !== progress.date) {
        return {
          status: 'partial'
        };
      }
      const id = progress.ids[progress.viewed];
      const url = progress.urls[id];
      const result = url ? await viewPost(content, quests, id, `${awa.context.baseURL}${url}`, signal) : 'unavailable';
      if (url) {
        progress.nextViewAt = Date.now() + (random(60, 180) * 1000);
      }
      if (result === 'rejected' && progress.retryId !== id) {
        progress.retryId = id;
        await saveProgress(file, progress);
        throw new Error(__('achievementPostRetry', id));
      }
      delete progress.retryId;
      if (result === 'viewed') {
        progress.viewed++;
      } else {
        // 移除队首失败项后，下一篇正好位于原已读位置。保存后恢复也不会漏掉它。
        progress.ids.splice(progress.viewed, 1);
        delete progress.urls[id];
        progress.skippedIds ??= [];
        progress.skippedIds.push(id);
      }
      await saveProgress(file, progress);
      if (result !== 'viewed') {
        new Logger(`${time()}${task.achievement}: ${__('achievementPostSkipped', id)}`);
        continue;
      }
      new Logger(`${time()}${__(`achievement${task.type}Viewed`, id, String(progress.viewed), String(progress.ids.length))}`);
    }
    if (progress.nextPage === 0) {
      return await checkFinalAchievement(awa, file, progress, task, signal);
    }
    // skippedIds 跨批次累积，不能作为当前批次有成功浏览记录的依据。
    if (!progress.viewed) {
      return {
        status: 'failed'
      };
    }
    return {
      status: progress.viewed === pagesPerDay * postsPerPage ? 'completed' : 'partial'
    };
  } catch (error) {
    if (signal?.aborted) {
      return {
        status: 'cancelled'
      };
    }
    const message = safeErrorMessage(error);
    new Logger(`${time()}${task.achievement}: ${message}`);
    return {
      status: 'failed',
      message
    };
  }
};
