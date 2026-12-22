import { translate } from '../i18n/messages';
import type { exportMeetingDelta } from './meetingExchange';
import { fetchJsonWithDeadline } from './requestLifecycle';
import { githubSpeakerId } from '@gonglun/core';

export type GitMeetingDelta = Awaited<ReturnType<typeof exportMeetingDelta>>;

export function githubRepositoryUrl(repositoryUrl: string): string {
  let url: URL;
  const input = repositoryUrl.trim();
  try { url = new URL(/^[\w.-]+\/[\w.-]+$/.test(input) ? 'https://github.com/' + input : input); }
  catch { throw new Error(translate('请输入 GitHub 仓库地址，例如 https://github.com/组织名/仓库名。')); }
  const repo = /^\/([\w-]+)\/([\w.-]+?)\/?$/.exec(url.pathname);
  if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash || !repo) {
    throw new Error(translate('请使用 GitHub 仓库首页的 HTTPS 地址。'));
  }
  const name = repo[2].replace(/\.git$/i, '');
  if (!name || /^\.+$/.test(name)) throw new Error(translate('GitHub 仓库名无效。'));
  return 'https://github.com/' + repo[1].toLowerCase() + '/' + name.toLowerCase();
}

export class GitHubRequestError extends Error {
  readonly retryAt?: number;
  constructor(readonly status: number, response: Response, rateLimitMessage = false) {
    const limited = status === 429 || (status === 403 &&
      (rateLimitMessage || response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));
    const descriptions: Record<number, string> = {
      401: translate('GitHub 凭证无效或已过期，请重新填写。'),
      403: translate('GitHub 拒绝操作，请检查账号的仓库访问权限和令牌的 Issues 权限。'),
      404: translate('没有找到 GitHub 仓库或讨论，请检查链接和账号权限。'),
      409: translate('GitHub 提交发生冲突，请稍后重试。'),
      422: translate('GitHub 未接受本次请求，请检查仓库是否启用了 Issues。'),
    };
    super(limited ? translate('GitHub 请求达到限额，请稍后重试。') : descriptions[status] || translate('GitHub 请求失败（HTTP ') + status + '）。');
    if (limited) {
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const delay = Number(response.headers.get('retry-after')) * 1000;
      this.retryAt = Math.max(reset, Date.now() + (delay || 60_000));
    }
  }

  static async from(response: Response) {
    // Some secondary-limit responses lack a Retry-After accessible to a browser.
    const details = response.status === 403 ? await response.json().catch(() => null) : null;
    return new GitHubRequestError(response.status, response, /rate limit|abuse detection/i.test(details?.message || ''));
  }
}

export async function gitHubRequest<T = unknown>(url: string, token: string, signal: AbortSignal, body?: unknown, method?: 'PATCH') {
  const headers = new Headers({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' });
  if (token.trim()) headers.set('Authorization', 'Bearer ' + token.trim());
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const { response, data } = await fetchJsonWithDeadline<T>(url, {
    method: method ?? (body === undefined ? 'GET' : 'POST'), headers, signal,
    credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'message' in data ? String(data.message) : '';
    const error = new GitHubRequestError(response.status, response, /rate limit|abuse detection/i.test(message));
    if (!error.retryAt && response.status === 403) error.message = translate('GitHub 拒绝访问。请检查账号的仓库权限及 Issues 读写权限。');
    if (response.status === 404 || response.status === 410) error.message = translate('找不到 GitHub 讨论，请检查链接、仓库访问权限及 Issues 设置。');
    throw error;
  }
  return { response, data };
}

export type GitHubAccount = { id: number; login: string; speakerId: string };
export async function authenticatedGitHubAccount(token: string, signal: AbortSignal): Promise<GitHubAccount> {
  const { data } = await gitHubRequest<{ login?: string; id?: number }>('https://api.github.com/user', token, signal);
  if (typeof data?.login !== 'string' || !data.login.trim() || typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id <= 0)
    throw new Error(translate('GitHub 未返回当前账号的身份，请重新连接。'));
  return { id: data.id, login: data.login, speakerId: await githubSpeakerId(data.id) };
}
