import { useTranslation } from '../i18n/useTranslation';
/** The same badge and explanation are used in the table, cards and container headers. */
export default function HomeFilterBadge({label,reason}:{label?:string|null;reason?:string}) {
  const t = useTranslation();
  if(!label)return null;
  const matched=label===t('命中');
  return <span data-home-filter-label={label} title={reason?t('{0}：\n{1}', matched?t('主页命中原因'):t('主页显示原因'), reason):undefined}
    style={{display:'inline-block',fontSize:10,fontWeight:700,padding:'2px 6px',marginRight:6,borderRadius:4,
      background:matched?'var(--surface-0e7490)':'var(--surface-374151)',color:matched?'var(--ink-cffafe)':'var(--ink-d1d5db)',whiteSpace:'nowrap'}}>{label}</span>;
}
