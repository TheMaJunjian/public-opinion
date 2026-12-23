import { publicationText, type PublicationReceipt } from './participation';
import { useTranslation } from '../../i18n/useTranslation';
import { useState } from 'react';
import type { ReaderPreview, ReaderTrip } from '../../context/ReaderGraphContext';
import DiscussionComposer from './DiscussionComposer';
import PublicationNotice from './PublicationNotice';
import { useDiscussion } from './useDiscussion';
import '../../theme/reader.css';

export default function GraphEditor({ trip, onPreview, refresh, mismatch }: {
  trip: ReaderTrip;
  onPreview(preview: ReaderPreview | null): void;
  refresh(): void;
  mismatch: boolean;
}) {
  const t = useTranslation();
  const { page, load, error, loading } = useDiscussion(trip.id);
  const [notice, setNotice] = useState(trip.receipt ?? '');
  function sent(_id: string, receipt: PublicationReceipt) {
    trip.receipt = receipt;
    setNotice(receipt);
    refresh();
    void load();
  }
  function returnToEditor() { trip.focusEditor = true; }
  return <section className="reader reader-graph-editor" aria-label={t('讨论草稿')}
    onClickCapture={returnToEditor} onInputCapture={returnToEditor}>
    <PublicationNotice owner={trip.owner} current={trip.id} onSent={sent} />
    {error && <div className="reader-alert" role="alert">{error}
      <button type="button" className="reader-quiet" onClick={() => void load()}>{t('重新加载')}</button>
    </div>}
    {!page && loading && <p role="status">{t('正在读取讨论…')}</p>}
    {mismatch && <div role="alert" className="reader-correction">{t('图中原文版本或可见范围已变。')}<button type="button" className="reader-quiet" disabled={loading} onClick={() => { void load(); refresh(); }}>{t('刷新讨论')}</button>
    </div>}
    {page && <>
      <div className="reader-graph-target">
        <strong>{t('参与讨论')}</strong>
        <span>{t('{0} · 第 {1} 版', page.message.author.username, page.message.revision)}</span>
        <p>{page.message.excerpt}</p>
      </div>
      <DiscussionComposer key={page.message.revision} target={page.message} terms={page.terms} stance={page.stance}
        onGraphPreview={onPreview} holdConfirmation={mismatch || loading || !!error} onSent={sent} hasNotice={!!notice}
        onStart={() => { setNotice(''); trip.receipt = null; }}
        onOriginalChanged={() => { setNotice('原文已更新，请核对新版后重新预览。'); void load(); refresh(); }} />
      {notice && <p role="status" className="reader-success">{publicationText(notice)}</p>}
    </>}
  </section>;
}
