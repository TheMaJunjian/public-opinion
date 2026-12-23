import { useErrorNotice, useTranslation } from '../../i18n/useTranslation';
import { useEffect, useRef, useState } from 'react';
import type { FeedPreview, InvitationView } from '@gonglun/core';
import { api } from '../../api';
import { dateTime, failure, Loading, usePage } from './Shared';
import type { PublishedDraft } from './fragmentDraft';

/** Only this member's public card. Selecting a preview reads the body once
 * more before the user can bind ranges and confirm the exact revision. */
export default function PublishedAnswerPicker({ row, choose }: {
  row: InvitationView; choose: (draft: PublishedDraft) => void;
}) {
  const t = useTranslation();
  const owner = row.invitee.id;
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const page = usePage(JSON.stringify([owner, cursor]), signal => api.getContact(owner, cursor, signal));
  const current = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useErrorNotice();
  useEffect(() => () => current.current?.abort(), []);

  async function read(preview: FeedPreview) {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setError('');
    setBusy(true);
    try {
      const { message } = await api.getDiscussion(preview.id, undefined, request.signal);
      if (request.signal.aborted) return;
      if (message.id !== preview.id || message.author.id !== owner || !message.textPartId)
        throw new Error(t('请换一条自己公开发表的纯文字发言。'));
      if (message.revision !== preview.revision) {
        page.reload();
        throw new Error(t('这条发言已更新，请重新核对版本。'));
      }
      choose({ text: message.content, marks: [], hasCorrections: message.hasCorrections,
        source: { messageId: message.id, revision: message.revision, partId: message.textPartId } });
    } catch (cause) {
      if (!request.signal.aborted) setError(failure(cause));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  if (!page.data) return <Loading {...page} />;
  const { messages, nextCursor } = page.data;
  const eligible = messages.filter(m => m.author.id === owner && m.id !== row.question.reference.messageId &&
    (row.rewards ? !row.items?.some(i => i.answer?.messageId === m.id) : m.id !== row.answer?.reference.messageId));
  function go(next: string[]) {
    setError('');
    setCursors(next);
  }
  return <fieldset className="invite-item-editor" disabled={busy}>
    <p className="reader-note">{t('从你的公开发言中选择一条，再核对全文和版本。只新增回应关系，不重复发布正文。')}</p>
    {error && <p role="alert" className="invite-warning">{error}</p>}
    {busy && <p role="status">{t('正在读取原文…')}</p>}
    {!eligible.length ? <p className="reader-note">{t('本页没有可选发言。')}</p> :
      <div className="invite-people invite-publications">
        {eligible.map(m => <button type="button" key={m.id} onClick={() => void read(m)}>
          <span>{m.excerpt}</span>
          <span className="reader-note">{t('{0} · 第 {1} 版', dateTime(m.createdAt), m.revision)}</span>
        </button>)}
      </div>}
    <div className="invite-links">
      {!!cursors.length && <button type="button" className="invite-link" onClick={() => go(cursors.slice(0, -1))}>{t('上一页')}</button>}
      {nextCursor && <button type="button" className="invite-link" onClick={() => go([...cursors, nextCursor])}>{t('更早的发言')}</button>}
    </div>
  </fieldset>;
}
