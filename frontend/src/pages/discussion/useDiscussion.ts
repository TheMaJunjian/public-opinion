import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { DiscussionPage } from '@gonglun/core';
import { api } from '../../api';

/** A retained page can return via Back after its permissions or replies changed. */
export function useDiscussion(id: string) {
  const [page, setPage] = useState<DiscussionPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  const latest = useRef<DiscussionPage>();
  const active = useRef(false);
  const load = useCallback(async (more = false) => {
    if (!active.current || !id) return;
    const previous = latest.current;
    const cursor = more ? previous?.nextCursor : null;
    if (more && !cursor) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError('');
    try {
      let next = await api.getDiscussion(id, cursor ?? undefined, controller.signal);
      if (controller.signal.aborted) return;
      const responses = new Map((cursor ? previous?.responses ?? [] : []).map(row => [row.relationId, row]));
      for (const row of next.responses) responses.set(row.relationId, row);
      // Restore the reader's window without trusting revoked previews on a refresh.
      const count = previous?.responses.length ?? 0;
      while (!more && next.nextCursor && responses.size < count && next.message.revision === previous?.message.revision) {
        const token = next.nextCursor;
        const following = await api.getDiscussion(id, token, controller.signal);
        if (controller.signal.aborted) return;
        if (following.nextCursor === token) throw new Error('回复分页未前进，请刷新后重试');
        for (const row of following.responses) responses.set(row.relationId, row);
        next = following;
      }
      latest.current = { ...next, responses: [...responses.values()] };
      setPage(latest.current);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes((reason as { status?: number }).status ?? 0)) {
        latest.current = undefined; setPage(undefined);
      }
      setError(reason instanceof Error ? reason.message : '讨论暂时无法加载，请重试');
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
  return { page, loading, error, load };
}
