import { getLocale, dateFormatter } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
const timeFormat=dateFormatter({year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

export default function MessageTime({value}:{value:string}) {
  const t = useTranslation();
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return null;
  return <time dateTime={date.toISOString()} title={t('发送时间：{0}', date.toLocaleString(getLocale(),{hour12:false}))} style={{fontSize:10,color:'var(--ink-94a3b8)',whiteSpace:'nowrap'}}>{timeFormat(date)}</time>;
}
