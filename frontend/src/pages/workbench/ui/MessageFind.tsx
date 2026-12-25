import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from '../../../i18n/useTranslation';
import { clearFindHighlight, compactPhrase, findMessages, highlightMessage, indexDiscussion, resultExcerpt } from '../../../utils/messageFind';
import type { DemoMessage } from '../../../utils/modelBridge';
import './message-find.css';

export type FindNavigation = (id: string, done: (found: boolean) => void) => void;
type Props = {
  messages: DemoMessage[];
  panel: RefObject<HTMLDivElement>;
  trigger: RefObject<HTMLButtonElement>;
  navigate: FindNavigation;
  view: 'graph' | 'list';
  open: boolean;
  setOpen: (open: boolean) => void;
};
export default function MessageFind({ messages, panel, trigger, navigate, view, open, setOpen }: Props) {
  const t = useTranslation();
  const [term, setTerm] = useState('');
  const [selected, select] = useState('');
  const [showList, setList] = useState(false);
  const [limit, setLimit] = useState(24);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const query = compactPhrase(term);
  const source = useMemo(() => open ? indexDiscussion(messages) : [], [open, messages]);
  const hits = useMemo(() => findMessages(source, query), [source, query]);
  const current = selected ? hits.findIndex(hit => hit.entry.id === selected) : -1;
  const cancel = useCallback(() => {
    generation.current++;
    clearFindHighlight();
  }, []);
  const dismiss = useCallback(() => {
    cancel();
    setOpen(false);
    select('');
    setList(false);
    setFailed(false);
    trigger.current?.focus({ preventScroll: true });
  }, [cancel, trigger, setOpen]);
  const change = useCallback((text: string) => {
    cancel();
    setTerm(text); select(''); setList(true); setFailed(false); setLimit(24);
  }, [cancel]);
  const locate = useCallback((id: string) => {
    cancel();
    const request = generation.current;
    select(id); setList(false); setFailed(false);
    input.current?.focus({ preventScroll: true });
    navigate(id, found => {
      if (generation.current !== request) return;
      setFailed(!found);
      if (found) requestAnimationFrame(() => {
        if (generation.current === request) highlightMessage(panel.current, id, query);
      });
    });
  }, [cancel, navigate, panel, query]);
  const move = (delta: number) => {
    if (!hits.length) return;
    const next = current < 0 ? (delta > 0 ? 0 : hits.length - 1) : (current + delta + hits.length) % hits.length;
    locate(hits[next].entry.id);
  };
  const lastView = useRef(view);
  useEffect(() => {
    const changed = view !== lastView.current;
    lastView.current = view;
    if (changed && open && current >= 0) locate(selected);
  }, [view, current, selected, locate, open]);
  useEffect(() => {
    if (!open) { cancel(); select(''); setList(false); setFailed(false); return; }
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    setList(true);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setList(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => { cancel(); document.removeEventListener('pointerdown', outside); };
  }, [open, cancel]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          (!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')) return;
      if (event.target instanceof HTMLElement && event.target !== input.current &&
        (event.target.isContentEditable || event.target.closest('input,textarea,select'))) return;
      event.preventDefault();
      const selection = window.getSelection();
      if (selection?.anchorNode && !selection.isCollapsed && panel.current?.contains(selection.anchorNode)) {
        change(compactPhrase(selection.toString()).slice(0, 240));
      }
      setOpen(true); setList(true);
      input.current?.focus({ preventScroll: true }); input.current?.select();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [panel, change, setOpen]);
  if (!open) return null;
  const status = !query ? t('可搜索 {0} 条消息', source.length) : !hits.length ? t('没有匹配的消息') :
    current < 0 ? t('找到 {0} 条消息', hits.length) : t('第 {0} 条，共 {1} 条', current + 1, hits.length);
  return <div className="message-find" role="search" aria-label={t('搜索当前讨论')} ref={root}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(); }
    }}>
    <div className="message-find-line">
      <input ref={input} type="search" className="message-find-input" value={term} maxLength={240}
        autoComplete="off" spellCheck={false} aria-label={t('搜索当前讨论')} placeholder={t('输入原文、作者或消息编号')}
        onChange={event => change(event.target.value)}
        onClick={() => setList(true)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          if (['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            move(event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1);
          }
        }}/>
      <span className="message-find-status" role="status" aria-live="polite">{failed ? t('未能定位这条消息') : status}</span>
      <button type="button" className="workbench-jump-button" disabled={!hits.length} title="Shift+Enter" onClick={() => move(-1)}>{t('上一条')}</button>
      <button type="button" className="workbench-jump-button" disabled={!hits.length} title="Enter" onClick={() => move(1)}>{t('下一条')}</button>
      <button type="button" className="workbench-jump-button" disabled={!hits.length}
        aria-expanded={showList && !!hits.length} onClick={() => setList(!showList)}>{t('结果列表')}</button>
      <button type="button" className="workbench-jump-button" title="Esc" aria-label={t('关闭文字搜索')} onClick={dismiss}>×</button>
    </div>
    {query && showList && !!hits.length && <div className="message-find-results" key={query}>
      {hits.slice(0, limit).map(hit => {
        const snippet = resultExcerpt(hit, query), entry = hit.entry;
        return <button className="message-find-hit" type="button" key={entry.id}
          aria-current={entry.id === selected || undefined} onClick={() => locate(entry.id)}>
          <b><bdi>{entry.number ? '#' + entry.number : entry.id}</bdi>{' · '}<bdi>{entry.by}</bdi></b>
          <span dir="auto">{snippet.before}{snippet.match && <mark>{snippet.match}</mark>}{snippet.after}</span>
        </button>;
      })}
      {hits.length > limit && <button type="button" className="workbench-jump-button message-find-more" onClick={() => setLimit(n => n + 24)}>{t('显示更多结果')}</button>}
    </div>}
  </div>;
}
