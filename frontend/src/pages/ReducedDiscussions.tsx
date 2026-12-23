import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { FeedPreview } from '@gonglun/core';
import { api } from '../api';
import { discussionPath } from '../utils/discussionRoutes';

interface Props {
  saving: boolean;
  restore: (item: FeedPreview) => Promise<boolean | undefined>;
}

function ReducedList({ saving, restore }: Props) {
  const t = useTranslation();
  const [rows, setRows] = useState<FeedPreview[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useErrorNotice();
  const [restored, setRestored] = useState(false);
  const request = useRef<AbortController>();

  async function load(next?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError('');
    try {
      const result = await api.getReducedFeed(next, controller.signal);
      if (controller.signal.aborted) return;
      setRows(current => [...new Map([...(next ? current : []), ...result.items].filter(row => row.excerpt)
        .map(row => [row.id, row])).values()]);
      setCursor(result.nextCursor);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure : '列表暂时无法读取');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useLayoutEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      setRows([]); setCursor(null);
      void load();
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('gonglun:feed-preferences', refresh);
    return () => {
      request.current?.abort();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('gonglun:feed-preferences', refresh);
    };
  }, []);
  async function show(item: FeedPreview) {
    if (await restore(item)) {
      setRows(current => current.filter(row => row.id !== item.id));
      setRestored(true);
    }
  }
  return <div className="feed-reduced-list">
    <p>{t('只有你能查看这份列表。恢复展示免费，已有关注和投入保持不变。')}</p>
    {restored && <p role="status">{t('已恢复展示，关注状态不变。')}</p>}
    {rows.map(item => <div key={item.id} className="feed-reduced-item">
      <Link to={discussionPath(item.id)} state={{ fromFeed: true }}>{item.excerpt}</Link>
      <button type="button" disabled={loading || saving} onClick={() => void show(item)}>{t('恢复展示')}</button>
    </div>)}
    {error ? <p role="alert">{error} <button type="button" onClick={() => void load(cursor ?? undefined)}>{t('重试')}</button></p>
      : loading ? <p role="status">{t('正在读取…')}</p>
        : cursor ? <button type="button" disabled={saving} onClick={() => void load(cursor)}>{t('查看更多已减少的讨论')}</button>
          : !rows.length && <p>{t('这里没有可恢复的讨论。')}</p>}
  </div>;
}

export default function ReducedDiscussions(props: Props) {
  const t = useTranslation();
  const [params, setParams] = useSearchParams();
  const open = params.get('reduced') === '1';
  function toggle() {
    const next = new URLSearchParams(params);
    if (open) next.delete('reduced');
    else next.set('reduced', '1');
    setParams(next, { replace: true });
  }
  return <div className="feed-reduced">
    <button type="button" aria-expanded={open} onClick={toggle}>{t('管理已减少的讨论')}</button>
    {open && <ReducedList {...props} />}
  </div>;
}
