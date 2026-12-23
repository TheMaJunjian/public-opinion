import { systemLabel, translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useMemo, useState } from 'react';
import type { ExportData } from '../api/client';
import type { useLocalCommentFeed } from '../hooks/useLocalCommentFeed';
import { suggestLocalRevision } from '../utils/localCommentFeed';
import { type Decision, activeText, decisions, intents, isOpinion } from '../utils/localCommentReview';
import { dialogStyles } from './dialogStyles';

type Props = {data: ExportData; feed: NonNullable<ReturnType<typeof useLocalCommentFeed>>; presenter?:string};
type Row = ExportData['messages'][number];
const short = (row: Row) => row.author + ' · ' + (row.content ?? '').slice(0,65);
function editorLabel(d: Decision, rows: Row[]) {
  const target = rows.find(m => m.id === d.targetId);
  return systemLabel(d.intent) + (isOpinion(d.intent) && !d.counted ? translate('（未计票）') : '') + (target ? ' → ' + short(target) : '');
}

function DecisionForm({data,feed,row,history,show,presenter}: Props & {
  row: Row; history:Decision[]; show:(result:string)=>void;
}) {
  const t = useTranslation();
  const current = history.at(-1)!;
  const previous = current.by === 'withdrawal' ? undefined : history.at(-2);
  const [intent,setIntent] = useState(current.intent);
  const [targetId,setTargetId] = useState(current.targetId);
  const [hint,setHint] = useState('');
  const [busy,setBusy] = useState(false);
  const [note,setNote] = useState('');
  const rows = data.messages;
  const targets = rows.slice(0,rows.indexOf(row)).filter(activeText).reverse();
  const evidence = current.evidenceId && rows.find(m => m.id === current.evidenceId);
  async function suggest() {
    setBusy(true); setNote(''); show('');
    try {
      const result = await suggestLocalRevision(data,row.id,hint);
      if (result) {
        setIntent(result.intent); setTargetId(result.targetId);
        setNote(t('已填入本地 AI 的建议，确认后才会生效。'));
      } else setNote(t('没有足够依据。请直接选择关系和目标，或改为独立发言。'));
    } catch { setNote(t('本地模型暂时不可用，可以手动修正。')); }
    finally {setBusy(false);}
  }
  async function save(restore?: Decision) {
    setBusy(true); setNote(''); show('');
    try {
      const next = restore ?? {intent,targetId};
      await feed.revise({sourceId:row.id,version:history.length,intent:next.intent,
        targetId:next.intent === '独立发言' ? '' : next.targetId},restore?.counted);
      show(restore ? t('已恢复上次判断，原话不变。') : t('主播已确认，AI 不会自动覆盖。'));
    } catch (error) {setNote(error instanceof Error ? error.message : t('保存失败，请重试。'));}
    finally {setBusy(false);}
  }
  return <>
    {(row.content?.length ?? 0) > 65 && <div style={{overflowWrap:'anywhere'}}>{row.content}</div>}
    <div style={{display:'grid',gap:5,borderLeft:'2px solid var(--border-default)',paddingLeft:10}}>
      {previous && <span>{t('原判断为「{0}」', editorLabel(previous,rows))}</span>}
      {evidence && activeText(evidence) && <span style={{overflowWrap:'anywhere'}}>{t('本人澄清「{0}」', evidence.content)}</span>}
      <strong>{current.by === 'host' ? t('主播已确认') : current.by === 'clarification' ? t('AI 已修正为') : current.by==='withdrawal' ? t('目标已下屏，现为') : t('AI 判断为')}{t('「{0}」', editorLabel(current,rows))}</strong>
      {previous?.counted && !current.counted && <small>{t('原来的{0}票已退出统计。', systemLabel(previous.intent))}</small>}
    </div>
    {feed.modelAvailable && presenter !== 'manual' && <>
      <input aria-label={t('补充上下文')} style={dialogStyles.input} disabled={busy} value={hint} maxLength={92}
        placeholder={t('可补充上下文，例如「他说的是夜班车」')} onChange={e=>setHint(e.target.value)} />
      <button type="button" disabled={busy} style={dialogStyles.button} onClick={()=>void suggest()}>{t('让 AI 重新判断')}</button>
    </>}
    <label>{t('关系')}<select aria-label={t('修正关系')} style={dialogStyles.input} value={intent} disabled={busy}
        onChange={e => setIntent(e.target.value as Decision['intent'])}>
        {intents.map(kind=><option key={kind} value={kind}>{systemLabel(kind)}</option>)}
      </select>
    </label>
    {intent !== '独立发言' && <label>{t('回复对象')}<select aria-label={t('修正回复对象')} style={dialogStyles.input} disabled={busy} value={targetId} onChange={e=>setTargetId(e.target.value)}>
        <option value="">{t('选择一条更早的发言')}</option>
        {targets.map(m=><option key={m.id} value={m.id}>{short(m)}</option>)}
      </select>
    </label>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      <button type="button" style={dialogStyles.primaryButton} disabled={busy || intent !== '独立发言' && !targetId}
        onClick={()=>void save()}>{t('确认并锁定')}</button>
      {previous && <button type="button" disabled={busy} style={dialogStyles.button}
        onClick={()=>void save(previous)}>{t('撤销上次修正')}</button>}
    </div>
    {note && <small role="status">{note}</small>}
  </>;
}

/** Lives inside the native meeting exchange dialog. Pin the selected source
 * when opening so new arrivals cannot move a pending edit to a different row. */
export function LocalCommentReview({data,feed,presenter}:Props) {
  const t = useTranslation();
  const [pinned,setPinned] = useState('');
  const [status,show] = useState('');
  const items = useMemo(()=>data.messages.flatMap(row=>{
    const history = decisions(row);
    return history.length ? [{row,history}] : [];
  }).reverse(),[data.messages]);
  if (!items.length) return null;
  const selected = items.find(x=>x.row.id === pinned);
  const initial = items.find(x=>x.row.id === feed.selectionId || x.history.at(-1)?.relationId === feed.selectionId)
    ?? items.find(x=>x.history.at(-1)?.by === 'clarification') ?? items[0];
  return <details onToggle={e => {setPinned(e.currentTarget.open ? initial.row.id : ''); show('');}}>
    <summary style={{cursor:'pointer'}}>{presenter ? t('调整上屏关系') : t('修正 AI 判断')}</summary>
    {selected && <div style={{display:'grid',gap:8,gridTemplateColumns:'minmax(0, 1fr)',paddingTop:8}}>
      <label>{t('观众原话')}<select aria-label={t('选择需要修正的弹幕')} style={dialogStyles.input} value={selected.row.id}
          onChange={e=>{setPinned(e.target.value);show('');}}>
          {items.map(({row,history})=><option key={row.id} value={row.id}>
            {history.at(-1)?.by === 'clarification' ? t('已修正 · ') : ''}{short(row)}
          </option>)}
        </select>
      </label>
      <DecisionForm key={selected.row.id + '/' + selected.history.length} {...selected} data={data} feed={feed} presenter={presenter} show={show} />
      {status && <small role="status">{status}</small>}
      <small>{t('只调整判断，原话和后续回复保留。旧关系退出统计，每个观众对同一条发言最多计一票。')}</small>
    </div>}
  </details>;
}
