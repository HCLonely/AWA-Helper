/**
 * @file src/core/Achievement/browseFeaturedPosts.ts
 * @description 新闻和视频成就共用倒序分页及浏览流程，按账号和内容类型分别保存进度。
 */
import * as fs from 'fs';
import * as path from 'path';
import { setTimeout as delay } from 'timers/promises';
import dayjs from 'dayjs';
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { isFeaturedPostPath, type FeaturedType } from '../../client/AWA/APIs/content/getFeaturedPosts';
import { Logger, push, random, safeErrorMessage, sleep, time } from '../../tools';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';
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
  nextViewAt: number;
  notified?: boolean;
}

/** 同日重启复用列表。最后一批即使跨日也保留未浏览的帖子和推送状态。 */
const loadProgress = (file: string, date: string): PostProgress => {
  const saved: PostProgress | undefined = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
  if (saved !== undefined) {
    if (!saved || typeof saved.date !== 'string' ||
      !Number.isInteger(saved.nextPage) || saved.nextPage < 0 || saved.nextPage > firstPage ||
      !Number.isInteger(saved.pagesFetched) || saved.pagesFetched < 0 || saved.pagesFetched > pagesPerDay ||
      !Array.isArray(saved.ids) || saved.ids.length > saved.pagesFetched * postsPerPage ||
      !saved.ids.every((id) => typeof id === 'string' && /^[1-9]\d*$/.test(id)) ||
      (saved.urls !== undefined && (!saved.urls || typeof saved.urls !== 'object' ||
        Array.isArray(saved.urls) || !Object.values(saved.urls).every(isFeaturedPostPath))) ||
      !Number.isInteger(saved.viewed) || saved.viewed < 0 || saved.viewed > saved.ids.length ||
      !Number.isSafeInteger(saved.nextViewAt) ||
      (saved.notified !== undefined && typeof saved.notified !== 'boolean')) {
      throw new Error('Invalid post achievement progress');
    }
    if (saved.nextPage === 0 || saved.date === date) {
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
    nextViewAt: saved?.nextViewAt ?? 0
  };
};

/** Windows 可能短暂占用目标文件。只重试写入，避免再次提交浏览记录。 */
const saveProgress = async (file: string, progress: PostProgress): Promise<void> => {
  const data = JSON.stringify(progress);
  for (let attempt = 0; ; attempt++) {
    try {
      atomicWriteFileSync(file, data);
      return;
    } catch (error) {
      const {
        code
      } = error as NodeJS.ErrnoException;
      if (attempt >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) {
        throw error;
      }
      await delay(50 * (attempt + 1));
    }
  }
};

/** 仅在最后一个帖子确认浏览成功后复查成就。查询失败或找不到成就时不误报未完成。 */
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
  const message = __(`achievement${task.type}Exhausted`, task.achievement);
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
      if (!url) {
        throw new Error(`Missing ${task.type} link for post ${id}`);
      }
      const link = `${awa.context.baseURL}${url}`;
      // 先打开帖子，再用同一完整链接发送心跳，最后记录浏览。
      await content.openPage(link);
      signal?.throwIfAborted();
      const track = await quests.sendTimeOnSite(link);
      signal?.throwIfAborted();
      if (!track.ok) {
        throw new Error(`sendTimeOnSite(${id}): ${track.state}`);
      }
      const result = await content.recordPostView(id, link);
      progress.nextViewAt = Date.now() + (random(60, 180) * 1000);
      if (result.ok) {
        progress.viewed++;
      }
      await saveProgress(file, progress);
      if (!result.ok) {
        throw new Error(`recordPostView(${id}): ${result.state}`);
      }
      new Logger(`${time()}${__(`achievement${task.type}Viewed`, id, String(progress.viewed), String(progress.ids.length))}`);
    }
    if (progress.nextPage === 0) {
      return await checkFinalAchievement(awa, file, progress, task, signal);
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
