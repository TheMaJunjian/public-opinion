import { translate } from '../../i18n/messages';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { DiscussionSearchField, DiscussionSearchHit, DiscussionSearchPage } from '@gonglun/core';
import { api } from '../../api';

type Search = { query: string; field: DiscussionSearchField };
type Step = 'search' | 'more' | 'verify';
type View = DiscussionSearchPage & {
  loading?: Step;
  placeholderHeight?: number;
  appendedAt?: number;
  error?: string;
  retry?: Step;
};
const empty: DiscussionSearchPage = { items: [], nextCursor: null };

// Skip empty windows without forcing one click per window. Bound both the
// number of requests and the time we keep starting new ones on a slow link.
async function scan(search: Search, from: string | undefined, signal: AbortSignal) {
  const started = performance.now();
  let cursor = from;
  for (let pass = 1; ; pass++) {
    const page = await api.searchDiscussions({ ...search, ...(cursor && { cursor }) }, signal);
    signal.throwIfAborted();
    if (cursor && page.nextCursor === cursor) throw new Error(translate('没有加载到更早的内容，请重试'));
    const items = page.items.filter(item => item.match);
    if (items.length || !page.nextCursor || pass === 10 || performance.now() - started >= 1200)
      return { items, nextCursor: page.nextCursor };
    cursor = page.nextCursor;
  }
}

// Back should restore the same window, even if new posts appeared at its head.
// Recheck only the IDs in it. Neither their availability nor their text is cached
// as authoritative, and the continuation still starts after the original window.
async function verify(search: Search, page: DiscussionSearchPage, signal: AbortSignal) {
  const items: DiscussionSearchHit[] = [];
  for (let offset = 0; offset < page.items.length; offset += 30) {
    const retain = page.items.slice(offset, offset + 30).map(item => item.id);
    const checked = await api.searchDiscussions({ ...search, retain }, signal);
    signal.throwIfAborted();
    items.push(...checked.items.filter(item => item.match));
  }
  return { items, nextCursor: page.nextCursor };
}

export function useDiscussionSearch(list: RefObject<HTMLDivElement>) {
  const [view, setView] = useState<View>();
  const current = useRef<{ search: Search; page?: DiscussionSearchPage }>();
  const pending = useRef<AbortController>();
  const run = useCallback(async (step: Step) => {
    if (!current.current) return;
    const { search, page } = current.current;
    const more = step === 'more' && page?.nextCursor;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setView({ ...(more ? page : empty), loading: step, placeholderHeight: step === 'verify' ? list.current?.offsetHeight : undefined });
    try {
      let result: DiscussionSearchPage;
      if (step === 'verify' && page) result = await verify(search, page, request.signal);
      else {
        const next = await scan(search, more || undefined, request.signal);
        const rows = new Map((more ? page.items : []).map(row => [row.id, row]));
        for (const item of next.items) rows.set(item.id, item);
        result = { items: [...rows.values()], nextCursor: next.nextCursor };
      }
      if (request.signal.aborted) return;
      current.current = { search, page: result };
      setView(more ? { ...result, appendedAt: page.items.length } : result);
    } catch (reason) {
      if (request.signal.aborted) return;
      const expired = (reason as { status?: number })?.status === 409;
      setView({ ...(more ? page : empty), retry: expired ? 'search' : step,
        error: reason instanceof Error ? reason.message : translate('搜索暂时不可用，请稍后重试') });
    } finally {
      if (!request.signal.aborted) pending.current = undefined;
    }
  }, [list]);
  useLayoutEffect(() => {
    const resume = () => {
      if (!current.current || document.hidden || pending.current) return;
      void run(current.current.page ? 'verify' : 'search');
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [run]);
  function search(query: string, field: DiscussionSearchField) {
    current.current = { search: { query, field } };
    void run('search');
  }
  function reset() {
    pending.current?.abort();
    pending.current = undefined;
    current.current = undefined;
    setView(undefined);
  }
  return { view, search, reset, run };
}
