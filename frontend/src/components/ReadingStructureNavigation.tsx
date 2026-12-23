import { useTranslation } from '../i18n/useTranslation';
import { relationDisplayName } from '../i18n/relations';
import { readingStructureDirections, readingStructureLabels, type ReadingNavigationMode, type ReadingNeighbors } from '../pages/workbench/model/readingStructure';
import MessageReferenceControl from './MessageReferenceControl';

export default function ReadingStructureNavigation({ mode, onMode, neighbors, scopeIds, allowedIds, pendingIds, nextId, disabled, confirmationPending,
  messageTypes, getMessageSummary, onVisit }: {
  mode: ReadingNavigationMode; onMode: (mode: ReadingNavigationMode) => void; neighbors: ReadingNeighbors;
  scopeIds: ReadonlySet<string>; allowedIds: ReadonlySet<string>; pendingIds: ReadonlySet<string>;
  nextId: string | null; disabled: boolean; confirmationPending: boolean; messageTypes: ReadonlyMap<string, string>;
  getMessageSummary: (id: string) => string; onVisit: (id: string) => void;
}) {
  const t = useTranslation();
  const candidates = mode === 'auto' ? [] : neighbors[mode];
  const directions = nextId ? readingStructureDirections.filter(direction => neighbors[direction].some(item => item.id === nextId)) : [];
  const reference = (id: string, label: string) => <MessageReferenceControl messageId={id} type={messageTypes.get(id) ?? t('消息')}
    summary={getMessageSummary(id)} initialView="summary" navigateLabel={label} onNavigate={onVisit} disabled={disabled} />;
  const buttonStyle = (value: ReadingNavigationMode) => ({
    background: mode === value ? 'var(--button-primary-bg)' : 'var(--button-secondary-bg)',
    color: mode === value ? 'var(--button-primary-text)' : 'var(--button-secondary-text)',
    borderColor: mode === value ? 'var(--button-primary-bg)' : 'var(--button-secondary-border)',
  });
  return <div role="group" aria-label={t('讨论关系导航')} data-reading-structure style={{ display: 'grid', gap: 6 }}>
    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
      <span>{t('继续阅读：')}</span>
      <button type="button" aria-pressed={mode === 'auto'} disabled={disabled} onClick={() => onMode('auto')} style={buttonStyle('auto')}>{t('按阅读顺序')}</button>
      {readingStructureDirections.map(direction => <button key={direction} type="button" aria-pressed={mode === direction} disabled={disabled}
        onClick={() => onMode(direction)} style={buttonStyle(direction)}>{t('{0}（{1}）', readingStructureLabels[direction], neighbors[direction].length)}</button>)}
    </div>
    <div data-reading-continue-target style={{ overflowWrap: 'anywhere' }}>
      {nextId ? <>{t('下一条 → {0}：', directions.length ? directions.map(direction => readingStructureLabels[direction]).join(' / ') : t('按阅读顺序 · 非直接相邻'))}{reference(nextId, t('直接阅读继续目标 {0}', nextId))}</>
        : <span style={{ color: 'var(--ink-94a3b8)' }}>{!confirmationPending ? t('当前消息无需再次确认，可选择其他消息阅读。')
          : mode === 'auto' ? t('当前队列没有其他待阅消息；确认后留在当前消息。') : t('当前范围内该方向没有其他待阅消息；确认后留在当前消息。')}</span>}
    </div>
    {mode !== 'auto' && <>
      <div style={{ color: 'var(--ink-94a3b8)' }}>{t('{0}点击候选可直接阅读，不改变已读状态。', mode === 'up' ? t('当前消息回复、引用或关联的直接前文。') : mode === 'down' ? t('直接回复、引用或关联当前消息的后续。') : t('与当前消息关联同一条直接前文的其他消息。'))}</div>
      <div aria-label={readingStructureLabels[mode]} style={{ maxHeight: 200, overflowY: 'auto', display: 'grid', gap: 7 }}>
        {candidates.map(candidate => <div key={candidate.id} data-reading-neighbor={candidate.id} style={{ overflowWrap: 'anywhere' }}>
          {reference(candidate.id, t('阅读{0} {1}', readingStructureLabels[mode], candidate.id))}
          <span style={{ color: 'var(--ink-94a3b8)' }}> · {candidate.relationTypes.map(type => relationDisplayName(type)).join(t('、'))}
            {' · '}{pendingIds.has(candidate.id) ? t('待阅') : t('已阅')}
            {!scopeIds.has(candidate.id) ? t(' · 范围外，点击继续追溯') : !allowedIds.has(candidate.id) ? t(' · 筛选隐藏，点击临时显示') : ''}</span>
          {candidate.viaIds.length > 0 && <div style={{ color: 'var(--ink-94a3b8)' }}>{t('共同前文：')}{candidate.viaIds.map((id, at) => <span key={id}>
            {at > 0 ? t('、') : ''}{reference(id, t('阅读共同前文 {0}', id))}</span>)}</div>}
        </div>)}
        {!candidates.length && <span style={{ color: 'var(--ink-94a3b8)' }}>{t('没有该方向的直接关联消息。')}</span>}
      </div>
    </>}
  </div>;
}
