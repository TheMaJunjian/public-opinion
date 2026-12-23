import { useTranslation } from '../../../i18n/useTranslation';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PerspectivePerson } from '../../../utils/readingIdentity';
import { api } from '../../../api';
import { personPath } from '../../../utils/discussionRoutes';
import type { WorkbenchPerspective } from '../useWorkbenchPerspective';
import './perspective.css';

export interface PerspectiveControls {
  model: WorkbenchPerspective;
  users: readonly PerspectivePerson[];
  speaker?: string | null;
  disabled?: boolean;
}

function Picker({ model, users, close }: PerspectiveControls & { close: () => void }) {
  const t = useTranslation();
  const { actor, offline, person } = model;
  const [text, setText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState<{ key: string; people: PerspectivePerson[]; error?: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const q = text.trim(), key = JSON.stringify([q, attempt, actor?.id, offline]);
  useEffect(() => {
    const element = dialog.current!;
    if (element.showModal) element.showModal();
    else element.setAttribute('open', '');
    element.querySelector('input')?.focus();
    return () => element.close?.();
  }, []);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { people } = await api.findContacts(q, controller.signal);
        if (!controller.signal.aborted) setResults({ key, people });
      } catch {
        if (!controller.signal.aborted) setResults({ key, people: [], error: t('暂时无法读取与会者') });
      }
    }, q ? 180 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [offline, key, q]);
  const available = offline ? { error: undefined, people: users.filter(u =>
    (u.duplicateName || u.username !== actor?.username) &&
    (u.username.toLowerCase().includes(q.toLowerCase()) || u.id === q)).slice(0, 20) } : results?.key === key ? results : undefined;
  const choose = (next?: PerspectivePerson) => { model.choose(next); close(); };
  return <dialog className="perspective-picker" ref={dialog} aria-labelledby={title} onCancel={close}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') close(); }}
    onClick={event => { event.stopPropagation(); if (event.target === dialog.current) close(); }}>
    <div className="perspective-picker-body">
      <header><h2 id={title}>{t('切换阅览视角')}</h2><button type="button" onClick={close}>{t('关闭')}</button></header>
      <p>{offline ? t('只使用本文件中的记录。切换视角不会修改发言署名。') :
        t('根据公开表态整理更正、分类和归并。没有个人选择时沿用公共推荐。发言、投票和出资仍使用你的账号。')}</p>
      <button type="button" className="perspective-self" onClick={() => choose()} aria-pressed={!person}>
        <span>{offline ? t('跟随本地身份') : t('我的视角')}{actor && <bdi> · {actor.username}</bdi>}</span>
        {!person && <small>{t('当前')}</small>}
      </button>
      <input aria-label={t('查找阅览视角')} type="search" value={text} maxLength={100}
        placeholder={offline ? t('搜索文件中的参与者') : t('输入与会者名字或账号')} onChange={event => setText(event.target.value)} />
      {!available ? <p role="status">{t('正在查找…')}</p> : available.error ? <p role="alert">{available.error}&#x3000;
        <button type="button" onClick={() => setAttempt(n => n + 1)}>{t('重试')}</button></p> :
        !available.people.length ? <p role="status">{t('未找到其他与会者')}</p> :
        <ul aria-label={t('可选视角')}>{available.people.map(entry =>
          <li key={JSON.stringify([entry.id, entry.username])}>
            <button type="button" onClick={() => choose(entry)} aria-pressed={entry.id === person?.id}>
              <span><bdi>{entry.username}</bdi>{(!offline || entry.duplicateName) && <small>{entry.id}</small>}</span>
              {entry.id === person?.id && <small>{t('当前')}</small>}
            </button>
            {!offline && <Link to={personPath(entry.id)} target="_blank" rel="noopener noreferrer">{t('名片 ↗')}</Link>}
          </li>)}</ul>}
    </div>
  </dialog>;
}

export function PerspectiveSwitch(props: PerspectiveControls) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="workbench-toolbar-action perspective-toggle" aria-haspopup="dialog"
      aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(true)}>{t('阅览视角')}</button>
    {open && !props.disabled && <Picker {...props} close={() => setOpen(false)} />}
  </>;
}

export function PerspectiveBanner({ model, disabled, speaker }: PerspectiveControls) {
  const t = useTranslation();
  const { person, actor, offline, pending, error, retry, choose } = model;
  if (!person && !pending && !error) return null;
  return <div className="perspective-banner" role={error ? 'alert' : 'status'} data-workbench-perspective>
    {error ? <><span>{t('{0}，已沿用自己的视角。', error)}</span><button type="button" onClick={retry}>{t('重试')}</button></> :
      pending ? <span>{t('正在读取公开视角…')}</span> : person && <>
        <strong>{t('阅览视角 · ')}<bdi>{person.username}</bdi>{person.duplicateName && t('（{0}）', person.id)}</strong>
        <span>{offline ? t('发言署名') : t('操作账号')} · <bdi>{(speaker === undefined ? actor?.username : speaker) ?? t('未设置')}</bdi></span>
        <span>{t('未表态处沿用公共推荐')}</span>
        {!offline && <Link to={personPath(person.id)} target="_blank" rel="noopener noreferrer">{t('名片 ↗')}</Link>}
        {!offline && <Link to={personPath(person.id) + '?section=comparison'} target="_blank" rel="noopener noreferrer">{t('观点对照 ↗')}</Link>}
      </>}
    <button type="button" disabled={disabled} onClick={() => choose()}>{offline ? t('跟随本地身份') : t('回到我的视角')}</button>
  </div>;
}
