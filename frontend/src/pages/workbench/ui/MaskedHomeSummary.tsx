import { useId, useRef, useState } from 'react';
import type { maskedHomeMessages } from '../projections/maskedHomeMessages';
import './masked-home.css';

export default function MaskedHomeSummary({ group, expanded, toggle, open }: {
  group: NonNullable<ReturnType<typeof maskedHomeMessages>>;
  expanded: boolean;
  toggle(): void;
  open(id: string, revision: number): void;
}) {
  const { direct, count, sources } = group;
  const reason = direct === count ? '审核未通过' : !direct ? '来源审核未通过'
    : `${direct} 条审核未通过，${count - direct} 条因来源被遮挡`;
  const only = sources.length === 1 ? sources[0] : undefined;
  const [details, setDetails] = useState(false);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="masked-home" role="group" aria-label="审核遮挡的消息"
    onKeyDown={event => {
      if (details && event.key === 'Escape') {
        event.stopPropagation(); setDetails(false); trigger.current?.focus();
      }
    }}>
    <span>{reason}，{expanded ? '已展开' : '已收起'} {count} 条消息</span>
    {only ? <button type="button" title={`${only.messageId} 第 ${only.revision} 版`}
      onClick={() => open(only.messageId, only.revision)}>查看审核记录</button>
      : <button ref={trigger} type="button" aria-expanded={details} aria-controls={listId}
        onClick={() => setDetails(value => !value)}>{details ? '收起审核' : `查看 ${sources.length} 项审核`}</button>}
    <button type="button" aria-expanded={expanded} onClick={() => { setDetails(false); toggle(); }}>{expanded ? '收起消息' : '展开消息'}</button>
    {!only && details && <ul id={listId} aria-label="按审核版本查看">
      {sources.map(source => <li key={JSON.stringify([source.messageId, source.revision])}>
        <button type="button" onClick={() => open(source.messageId, source.revision)}>
          <bdi dir="ltr" title={source.messageId}>{source.messageId}</bdi>
          <span>第 {source.revision} 版</span><span>涉及 {source.count} 条消息</span>
        </button>
      </li>)}
    </ul>}
  </div>;
}
