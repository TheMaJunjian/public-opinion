import { useTranslation } from '../i18n/useTranslation';
import type { ComponentProps } from 'react';
import ThemeIcon from '../theme/ThemeIcon';

/** Derived membership statistics are descriptive, never an addressable message part. */
export default function MessageMemberCount({ total, direct, showEnterHint = false, ...props }: Omit<ComponentProps<'span'>, 'children'> & {
  total?: number;
  direct?: number;
  showEnterHint?: boolean;
}) {
  const t = useTranslation();
  const description = total === undefined ? t('成员统计尚未就绪')
    : t('{0}含内部容器共 {1} 条消息，已按消息编号去重', direct === undefined ? '' : t('直接成员 {0} 条，', direct), total);
  return <><span {...props} data-message-member-count="true" title={description} aria-label={description}>
    <ThemeIcon name="message" fallback="💬" />{t(' {0} 条消息', total ?? '—')}</span>{showEnterHint&&<span data-message-entry-hint="true" style={{marginLeft:'auto',fontSize:11,opacity:0.8,whiteSpace:'nowrap'}}>{t('双击进入')}</span>}</>;
}
