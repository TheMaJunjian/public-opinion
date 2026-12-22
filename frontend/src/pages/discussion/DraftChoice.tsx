import { useTranslation } from '../../i18n/useTranslation';
import { actionNames, isVote, type Draft } from './participation';

function Option({ draft, guest, choose }: { draft: Draft; guest?: boolean; choose: () => void }) {
  const t = useTranslation();
  const label = guest ? t('访客草稿') : t('账号草稿');
  const vote = isVote(draft.action);
  return <section aria-label={label}>
    <strong>{label}</strong>
    <p className="reader-note">
      {actionNames[draft.action]}{vote && (draft.points ? <>{t(' · 投入 {0} 点', draft.points)}</> : t(' · 未填投入点数'))}
      {draft.revision && <>{t(' · 第 {0} 版', draft.revision)}</>}
      {vote && draft.omitReason && draft.content && <>{t(' · 理由不随表态公开')}</>}
    </p>
    {draft.content ? <textarea aria-label={label + t('全文')} readOnly rows={3} value={draft.content}
      onFocus={event => event.currentTarget.select()} /> : <p className="reader-note">{vote ? t('只表态，不附理由') : t('未填写正文')}</p>}
    <button type="button" className="reader-more" onClick={choose}>{guest ? t('使用刚才的访客草稿') : t('保留账号草稿')}</button>
  </section>;
}

export default function DraftChoice({ visitor, account, choose }: {
  visitor: Draft; account: Draft; choose: (value: Draft) => void;
}) {
  const t = useTranslation();
  return <div className="reader-form">
    <strong>{t('继续编辑哪一份？')}</strong>
    <p className="reader-note">{t('选定后只保留一份。想留下两份，请先复制文字。')}</p>
    <div className="reader-draft-choice">
      <Option guest draft={visitor} choose={() => choose(visitor)} />
      <Option draft={account} choose={() => choose(account)} />
    </div>
  </div>;
}
