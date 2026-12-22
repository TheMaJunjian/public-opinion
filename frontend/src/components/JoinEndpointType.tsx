import { useTranslation } from '../i18n/useTranslation';
import type { DemoMessage } from '../utils/modelBridge';
import { getMessageTypeLabel } from '../utils/messageDisplay';

export default function JoinEndpointType({ messageId, messages, containerType, containerLabel = false }: {
  messageId: string; messages: ReadonlyMap<string, DemoMessage>; containerType?: string; containerLabel?: boolean;
}) {
  const t = useTranslation();
  const message = messages.get(messageId);
  const concreteType = ({ CLASSIFY: t('分类'), SUMMARY: t('总结'), ARRANGE: t('排列'), MERGE: t('归并') } as Record<string, string>)[(message?.relationType ?? containerType)?.toUpperCase() ?? ''];
  const label = concreteType ?? (message ? getMessageTypeLabel(message) : t('类型未知'));
  if (containerLabel) return <span data-join-endpoint-type={messageId} data-join-container-label="true"
    style={{fontSize:11,color:'var(--ink-9ca3af)',flexShrink:0}}>{t('【{0}】ID：', concreteType ?? t('容器'))}</span>;
  return <span data-join-endpoint-type={messageId} style={{fontSize:10,fontWeight:600,color:'var(--ink-a5b4fc)',padding:'1px 4px',borderRadius:3,
    background:'var(--surface-rgba-129-140-248-0-14)',whiteSpace:'nowrap',flexShrink:0}}>{t('【{0}】', label)}</span>;
}
