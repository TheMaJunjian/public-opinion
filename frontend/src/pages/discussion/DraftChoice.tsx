import { actionNames, isVote, type Draft } from './participation';

function Option({ draft, guest, choose }: { draft: Draft; guest?: boolean; choose: () => void }) {
  const label = guest ? '访客草稿' : '账号草稿';
  const vote = isVote(draft.action);
  return <section aria-label={label}>
    <strong>{label}</strong>
    <p className="reader-note">
      {actionNames[draft.action]}{vote && (draft.points ? <> · 投入 {draft.points} 点</> : ' · 未填投入点数')}
      {draft.revision && <> · 第 {draft.revision} 版</>}
      {vote && draft.omitReason && draft.content && <> · 理由不随表态公开</>}
    </p>
    {draft.content ? <textarea aria-label={label + '全文'} readOnly rows={3} value={draft.content}
      onFocus={event => event.currentTarget.select()} /> : <p className="reader-note">{vote ? '只表态，不附理由' : '未填写正文'}</p>}
    <button type="button" className="reader-more" onClick={choose}>{guest ? '使用刚才的访客草稿' : '保留账号草稿'}</button>
  </section>;
}

export default function DraftChoice({ visitor, account, choose }: {
  visitor: Draft; account: Draft; choose: (value: Draft) => void;
}) {
  return <div className="reader-form">
    <strong>继续编辑哪一份？</strong>
    <p className="reader-note">选定后只保留一份。想留下两份，请先复制文字。</p>
    <div className="reader-draft-choice">
      <Option guest draft={visitor} choose={() => choose(visitor)} />
      <Option draft={account} choose={() => choose(account)} />
    </div>
  </div>;
}
