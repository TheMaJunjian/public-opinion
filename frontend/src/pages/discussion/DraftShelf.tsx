import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { FeedItem } from '@gonglun/core';
import { discussionDate, draftPath } from '../../utils/discussionRoutes';
import { actionNames, isVote } from './participation';
import { discardDraft, useDraftReminder, useLocalDrafts, type LocalDraft } from './draftStorage';

function DraftRow({ entry, subject, waiting }: { entry: LocalDraft; subject?: string; waiting: boolean }) {
  const { id, draft, sending } = entry;
  const [view, setView] = useState<'text' | 'delete' | 'error'>();
  const { action, content, revision, savedAt } = draft;
  const label = actionNames[action];
  return <li>
    <div className="reader-row">
      <strong>{label}{isVote(action) && <> · {draft.points} 点{draft.omitReason && ' · 仅表态'}</>}</strong>
      <span>{revision && <>第 {revision} 版{savedAt && ' · '}</>}{savedAt && discussionDate(new Date(savedAt).toISOString())}</span>
    </div>
    {waiting && <p>已设置点数提醒</p>}
    {subject && <p className="draft-target">回应 <span>{subject}</span></p>}
    {content && <p className="draft-snippet">{content.slice(0, 180)}{content.length > 180 && '…'}</p>}
    {view === 'text' && <textarea rows={4} readOnly value={content} aria-label="草稿全文"
      onFocus={event => event.currentTarget.select()} />}
    {view === 'error' && <p role="alert">删除失败，请重新打开首页后再试。</p>}
    {sending ? <p role="status">正在发布这份草稿…</p> : view === 'delete' ? <div className="draft-row-actions">
      <span>删除后无法找回。</span>
      <button type="button" onClick={() => setView(undefined)}>保留</button>
      <button type="button" onClick={() => { if (!discardDraft(entry)) setView('error'); }}>确认删除</button>
    </div> : <div className="draft-row-actions">
      <Link to={draftPath(id)} state={{ fromFeed: true, resumeDraft: true }}
        aria-label={id ? '继续编辑' + label : '继续起草讨论'}>继续编辑</Link>
      {content && <button type="button" aria-expanded={view === 'text'} onClick={() => setView(view === 'text' ? undefined : 'text')}>
        {view === 'text' ? '收起全文' : '取回文字'}</button>}
      <button type="button" onClick={() => setView('delete')}>删除</button>
    </div>}
  </li>;
}

/** Never fetch a discussion to list drafts or store a copy of another person's
 * post. Show only the reader's own writing, and only on explicit disclosure. */
export default function DraftShelf({ owner, items }: { owner?: string; items: FeedItem[] }) {
  const drafts = useLocalDrafts(owner);
  const reminder = useDraftReminder(owner);
  const [open, setOpen] = useState(false);
  const latest = drafts.find(row => !row.sending);
  if (!drafts.length) return null;
  const subjects = new Map<string, string>();
  if (open) for (const item of items) {
    subjects.set(item.id, item.excerpt);
    if (item.inReplyTo) subjects.set(item.inReplyTo.message.id, item.inReplyTo.message.excerpt);
    for (const update of item.updates) subjects.set(update.id, update.excerpt);
  }
  return <section className="draft-shelf" aria-label="本标签页的草稿">
    <div className="reader-row">
      <button className="draft-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        我的草稿 <span>{drafts.length}</span></button>
      {!open && latest && (reminder && reminder.id === latest.id ? <span>仅存于本标签页</span> :
        <Link to={draftPath(latest.id)} state={{ fromFeed: true, resumeDraft: true }}>
          继续上次编辑 <span aria-hidden="true">→</span></Link>)}
      {!latest && !open && <span role="status">正在发布…</span>}
    </div>
    {open && <>
      <p>草稿只暂存在本标签页。关闭前可取回文字，另存重要内容。</p>
      <ul>{drafts.map(entry => <DraftRow key={entry.key} entry={entry} subject={entry.id && subjects.get(entry.id)}
        waiting={!!reminder && reminder.id === entry.id} />)}</ul>
    </>}
  </section>;
}
