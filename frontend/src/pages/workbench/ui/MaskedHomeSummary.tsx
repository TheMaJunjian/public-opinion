import { useTranslation } from '../../../i18n/useTranslation';
import { useId, useRef, useState } from 'react';
import type { maskedHomeMessages } from '../projections/maskedHomeMessages';
import './masked-home.css';

export default function MaskedHomeSummary({ group, expanded, toggle, open }: {
  group: NonNullable<ReturnType<typeof maskedHomeMessages>>;
  expanded: boolean;
  toggle(): void;
  open(id: string, revision: number): void;
}) {
  const t = useTranslation();
  const { direct, count, sources } = group;
  const reason = direct === count ? t('审核未通过') : !direct ? t('来源审核未通过')
    : t('{0} 条审核未通过，{1} 条因来源被遮挡', direct, count - direct);
  const only = sources.length === 1 ? sources[0] : undefined;
  const [details, setDetails] = useState(false);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="masked-home" role="group" aria-label={t('审核遮挡的消息')}
    onKeyDown={event => {
      if (details && event.key === 'Escape') {
        event.stopPropagation(); setDetails(false); trigger.current?.focus();
      }
    }}>
    <span>{t('{0}，{1} {2} 条消息', reason, expanded ? t('已展开') : t('已收起'), count)}</span>
    {only ? <button type="button" title={t('{0} 第 {1} 版', only.messageId, only.revision)}
      onClick={() => open(only.messageId, only.revision)}>{t('查看审核记录')}</button>
      : <button ref={trigger} type="button" aria-expanded={details} aria-controls={listId}
        onClick={() => setDetails(value => !value)}>{details ? t('收起审核') : t('查看 {0} 项审核', sources.length)}</button>}
    <button type="button" aria-expanded={expanded} onClick={() => { setDetails(false); toggle(); }}>{expanded ? t('收起消息') : t('展开消息')}</button>
    {!only && details && <ul id={listId} aria-label={t('按审核版本查看')}>
      {sources.map(source => <li key={JSON.stringify([source.messageId, source.revision])}>
        <button type="button" onClick={() => open(source.messageId, source.revision)}>
          <bdi dir="ltr" title={source.messageId}>{source.messageId}</bdi>
          <span>{t('第 {0} 版', source.revision)}</span><span>{t('涉及 {0} 条消息', source.count)}</span>
        </button>
      </li>)}
    </ul>}
  </div>;
}
