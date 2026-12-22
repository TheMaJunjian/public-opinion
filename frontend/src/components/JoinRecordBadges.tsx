import { useTranslation } from '../i18n/useTranslation';
import type { Relation } from '../types';

export type JoinRecordDirection = 'incoming' | 'outgoing';

/** Member: 加入 (JOIN targets it). Container: 被加入 (JOIN names it as parent). */
export default function JoinRecordBadges({ messageId, memberRecords = [], containerRecords = [], isContainer = false,
  isEffective, onOpen, compact = false,
}: {
  messageId: string;
  memberRecords?: readonly Relation[];
  containerRecords?: readonly Relation[];
  isContainer?: boolean;
  isEffective: (record: Relation) => boolean;
  onOpen?: (messageId: string, direction: JoinRecordDirection) => void;
  compact?: boolean;
}) {
  const t = useTranslation();
  if (!onOpen || (!memberRecords.length && !containerRecords.length && !isContainer)) return null;
  const badge = (label: string, records: readonly Relation[], direction: JoinRecordDirection) => {
    const active = records.filter(isEffective).length;
    const description = direction === 'incoming' ? t('此消息加入容器的全部加入消息') : t('成员加入此容器的全部加入消息');
    return <button type="button" data-join-direction={direction} aria-label={t('查看{0}消息（{1}条）', label, records.length)}
      title={t('查看{0}，包含历史记录；共 {1} 条，{2}', description, records.length, direction==='outgoing'?t('{0} 条当前采用，{1} 条未采用', active, records.length-active):t('{0} 条生效', active))}
      onClick={event => { event.stopPropagation(); onOpen(messageId, direction); }}
      onMouseDown={event => event.stopPropagation()} onMouseUp={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      style={{ flexShrink: 0, fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 4,
        background: direction === 'incoming' ? 'var(--surface-rgba-59-130-246-0-14)' : 'var(--surface-rgba-16-185-129-0-14)',
        color: direction === 'incoming' ? 'var(--ink-bfdbfe)' : 'var(--ink-a7f3d0)', border: '1px solid var(--line-475569)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      {t('{0}：{1}', label, records.length)}{!compact && <span style={{ fontWeight: 400 }}>{t('（{0} {1}）', active, direction==='outgoing'?t('当前采用'):t('生效'))}</span>}
    </button>;
  };
  return <span style={{ display: 'inline-flex', alignSelf: 'flex-start', alignItems: 'center', gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
    {memberRecords.length > 0 && badge(t('加入'), memberRecords, 'incoming')}
    {(isContainer || containerRecords.length > 0) && badge(t('被加入'), containerRecords, 'outgoing')}
  </span>;
}
