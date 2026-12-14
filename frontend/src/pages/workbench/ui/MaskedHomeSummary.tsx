import type { maskedHomeMessages } from '../projections/maskedHomeMessages';
import './masked-home.css';

export default function MaskedHomeSummary({ group, expanded, toggle, open }: {
  group: NonNullable<ReturnType<typeof maskedHomeMessages>>;
  expanded: boolean;
  toggle(): void;
  open(id: string, revision: number): void;
}) {
  const { direct, count, sources } = group;
  const reason = direct === count ? '审核未通过' : !direct ? '来源审核未通过' : '本条或来源审核未通过';
  const only = sources.length === 1 ? sources[0] : undefined;
  return <div className="masked-home" role="group" aria-label="审核遮挡的消息">
    <span>{reason}，{expanded ? '已展开' : '已收起'} {count} 条消息</span>
    {only && <button type="button" title={`${only.messageId} 第 ${only.revision} 版`}
      onClick={() => open(only.messageId, only.revision)}>查看审核记录</button>}
    <button type="button" aria-expanded={expanded} onClick={toggle}>{expanded ? '收起消息' : '展开消息'}</button>
  </div>;
}
