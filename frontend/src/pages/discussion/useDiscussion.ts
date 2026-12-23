import { UiError } from '../../i18n/messages';
import { useErrorNotice } from '../../i18n/useTranslation';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { DiscussionFilter, DiscussionPage } from '@gonglun/core';
import { api } from '../../api';

type View = { filter: DiscussionFilter; page: DiscussionPage };

/** A retained page can return via Back after its permissions or replies changed. */
export function useDiscussion(id: string) {
  const [view, setView] = useState<View>();
  const [filter, setFilter] = useState<DiscussionFilter>('all');
  const requested = useRef<DiscussionFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useErrorNotice();
  const request = useRef<AbortController>();
  const latest = useRef<View>();
  const active = useRef(false);
  const load = useCallback(async (more = false, query: DiscussionFilter = requested.current) => {
    if (!active.current || !id) return;
    const previous = latest.current?.filter === query ? latest.current.page : undefined;
    const cursor = more ? previous?.nextCursor : null;
    if (more && !cursor) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    requested.current = query;
    setFilter(query);
    setLoading(true); setError('');
    try {
      let next = await api.getDiscussion(id, cursor ?? undefined, controller.signal, query);
      if (controller.signal.aborted) return;
      const responses = new Map((cursor ? previous?.responses ?? [] : []).map(row => [row.relationId, row]));
      for (const row of next.responses) responses.set(row.relationId, row);
      // Restore the reader's window without trusting revoked previews on a refresh.
      const count = previous?.responses.length ?? 0;
      while (!more && next.nextCursor && responses.size < count && next.message.revision === previous?.message.revision) {
        const token = next.nextCursor;
        const following = await api.getDiscussion(id, token, controller.signal, query);
        if (controller.signal.aborted) return;
        if (following.nextCursor === token) throw new UiError('回复分页未前进，请刷新后重试');
        for (const row of following.responses) responses.set(row.relationId, row);
        next = following;
      }
      const updated = { ...next, responses: [...responses.values()] };
      latest.current = { filter: query, page: updated };
      setView(latest.current);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes((reason as { status?: number }).status ?? 0)) {
        latest.current = undefined; setView(undefined);
      }
      setError(reason instanceof Error ? reason : new UiError('讨论暂时无法加载，请重试'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        window.dispatchEvent(new Event('gonglun:entry-ready'));
      }
    }
  }, [id]);
  useLayoutEffect(() => {
    active.current = true;
    const refresh = () => { if (!document.hidden) void load(); };
    void load();
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active.current = false; request.current?.abort();
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);
  // Preserve the original, participation panel and any open draft during a
  // filter request, but never label old results with the newly selected type.
  const switching = !!view && view.filter !== filter;
  return { page: view?.page, loading, error, load, filter, switching };
}
