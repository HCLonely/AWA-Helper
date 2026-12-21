/**
 * @file src/core/Achievement/readNewsArticles.ts
 * @description 按本地日期倒序读取两页新闻，保存当天的列表和浏览进度。
 */
import * as fs from 'fs';
import * as path from 'path';
import { setTimeout as delay } from 'timers/promises';
import dayjs from 'dayjs';
import type { AWAApiClient } from '../../client/AWA/AWAApiClient';
import { Logger, push, random, safeErrorMessage, sleep, time } from '../../tools';
import { atomicWriteFileSync } from '../../tools/config/YamlConfig';
import type { TaskOutcome } from '../TaskOutcome';
import { achievementCatalog } from './catalog';

const newsAchievement = achievementCatalog.readNews;
const firstPage = 35;
const pagesPerDay = 2;
const postsPerPage = 15;

interface NewsProgress {
  date: string;
  /** 0 表示已取到第 1 页，仍须完成队列中的浏览记录。 */
  nextPage: number;
  pagesFetched: number;
  ids: string[];
  viewed: number;
  nextViewAt: number;
  notified?: boolean;
}

/** 同日重启复用列表。最后一批即使跨日也保留未读文章和推送状态。 */
const loadProgress = (file: string, date: string): NewsProgress => {
  const saved: NewsProgress | undefined = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
  if (saved !== undefined) {
    if (!saved || typeof saved.date !== 'string' ||
      !Number.isInteger(saved.nextPage) || saved.nextPage < 0 || saved.nextPage > firstPage ||
      !Number.isInteger(saved.pagesFetched) || saved.pagesFetched < 0 || saved.pagesFetched > pagesPerDay ||
      !Array.isArray(saved.ids) || saved.ids.length > saved.pagesFetched * postsPerPage ||
      !saved.ids.every((id) => typeof id === 'string' && /^[1-9]\d*$/.test(id)) ||
      !Number.isInteger(saved.viewed) || saved.viewed < 0 || saved.viewed > saved.ids.length ||
      !Number.isSafeInteger(saved.nextViewAt) ||
      (saved.notified !== undefined && typeof saved.notified !== 'boolean')) {
      throw new Error('Invalid news achievement progress');
    }
    if (saved.nextPage === 0 || saved.date === date) {
      saved.date = date;
      return saved;
    }
  }
  return {
    date,
    nextPage: saved?.nextPage ?? firstPage,
    pagesFetched: 0,
    ids: [],
    viewed: 0,
    nextViewAt: saved?.nextViewAt ?? 0
  };
};

/** Windows 可能短暂占用目标文件。只重试写入，避免再次提交浏览记录。 */
const saveProgress = async (file: string, progress: NewsProgress): Promise<void> => {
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

/** 仅在最后一篇确认浏览成功后复查成就。查询失败或找不到成就时不误报未完成。 */
const checkFinalAchievement = async (awa: AWAApiClient, file: string, progress: NewsProgress, signal?: AbortSignal): Promise<TaskOutcome> => {
  if (progress.notified) {
    return {
      status: 'skipped'
    };
  }
  signal?.throwIfAborted();
  const achievements = await awa.achievement.getAll();
  signal?.throwIfAborted();
  const achievement = achievements.find((item) => item.description === newsAchievement);
  if (!achievement) {
    throw new Error(`Unable to verify ${newsAchievement}`);
  }
  if (achievement.completed) {
    return {
      status: 'completed'
    };
  }
  const message = __('achievementNewsExhausted', newsAchievement);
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

/** 使用已验证的 AWA 账号区分进度。每页获取后和每篇浏览后均原子保存。 */
export const readNewsArticles = async (awa: AWAApiClient, directory: string, signal?: AbortSignal): Promise<TaskOutcome> => {
  try {
    const {
      userId
    } = awa.context;
    if (!userId || !/^\d+$/.test(userId)) {
      throw new Error('AWA user ID is not initialized');
    }
    const file = path.join(directory, `news-${userId}.json`);
    const today = () => dayjs().format('YYYY-MM-DD');
    const progress = loadProgress(file, today());
    const {
      content
    } = awa;
    while (progress.nextPage > 0 && progress.pagesFetched < pagesPerDay) {
      if (signal?.aborted || today() !== progress.date) {
        return {
          status: signal?.aborted ? 'cancelled' : 'partial'
        };
      }
      const page = progress.nextPage;
      const ids = await content.getNewsPostIds(page);
      if (page === 1 && !ids.length) {
        throw new Error('No news articles found on page 1');
      }
      progress.ids = [...new Set([...progress.ids, ...ids.slice(0, postsPerPage)])];
      progress.pagesFetched++;
      progress.nextPage = page - 1;
      await saveProgress(file, progress);
      new Logger(`${time()}${__('achievementNewsPage', String(page), String(progress.ids.length))}`);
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
      const result = await content.recordPostView(id);
      progress.nextViewAt = Date.now() + (random(60, 180) * 1000);
      if (result.ok) {
        progress.viewed++;
      }
      await saveProgress(file, progress);
      if (!result.ok) {
        throw new Error(`recordPostView(${id}): ${result.state}`);
      }
      new Logger(`${time()}${__('achievementNewsViewed', id, String(progress.viewed), String(progress.ids.length))}`);
    }
    if (progress.nextPage === 0) {
      return await checkFinalAchievement(awa, file, progress, signal);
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
    new Logger(`${time()}${newsAchievement}: ${message}`);
    return {
      status: 'failed',
      message
    };
  }
};
