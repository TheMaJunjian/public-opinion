import { errorLabel, getLocale, systemLabel, translate, UiError } from '../../i18n/messages';
import { useErrorNotice, useLocale, useTranslation } from '../../i18n/useTranslation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { contactWaivers, type ContactPolicy, type Participant } from '@gonglun/core';
import { personPath } from '../../utils/discussionRoutes';
import { useParticipationQuote } from '../discussion/useParticipationQuote';
import '../../theme/reader.css';
import './invitations.css';

export const dateTime = (date: string) => new Date(date).toLocaleString(getLocale(), {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
export const failure = (error: unknown) => error instanceof Error ? error : new UiError('暂时无法完成操作，请稍后重试');
export function Person({ person }: { person: Participant }) {
  return person.id === 'system' ? <span>{systemLabel(person.username)}</span> :
    <Link className="invite-person" to={personPath(person.id)}>{person.username}</Link>;
}
export function SignIn({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  return <Link to="/login" className="reader-primary" state={{ returnTo: pathname + search }}>{children}</Link>;
}
export function ContactTerms({ policy }: { policy: ContactPolicy }) {
  const t = useTranslation();
  if (!policy.accepting) return <span>{t('已暂停接收新邀请')}</span>;
  if (policy.pricing === 'deposit') return <span>{t('联系押金 {0} 点 · {1}应退回', policy.minimum, systemLabel(contactWaivers[policy.waiver]))}</span>;
  return <span>{policy.minimum ? t('邀答报酬 {0} 点起 · 可共同出资', policy.minimum) : t('可直接邀请 · 报酬自愿')}</span>;
}
export function PageHeader({ title, back = '/', label = translate('公开讨论'), children }: {
  title: string; back?: string; label?: string; children?: ReactNode;
}) {
  return <header className="invite-header">
    <div><Link to={back} className="invite-back">← {label}</Link><h1>{title}</h1></div>
    <div className="invite-links">{children}</div>
  </header>;
}

/** Each route key includes the viewer. Never render a previous person's
 * private status while loading the next route or switching accounts. */
export function usePage<T>(key: string, load: (signal: AbortSignal) => Promise<T>, source?: object) {
  useLocale();
  const loader = useRef(load);
  loader.current = load;
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; source?: object; value?: T; error?: Error }>();
  useEffect(() => {
    const pending = new AbortController();
    setResult(undefined);
    loader.current(pending.signal).then(value => {
      if (!pending.signal.aborted) setResult({ key, source, value });
    }).catch(error => {
      if (!pending.signal.aborted) setResult({ key, source, error: failure(error) });
    });
    return () => pending.abort();
  }, [key, refresh, source]);
  const current = result?.key === key && result.source === source ? result : undefined;
  const reload = useCallback(() => setRefresh(n => n + 1), []);
  return { data: current?.value, error: current?.error && errorLabel(current.error), reload };
}
export function Loading({ error, reload }: { error?: string; reload: () => void }) {
  const t = useTranslation();
  return <div className="reader-card">{error
    ? <p role="alert">{error} <button type="button" className="reader-quiet" onClick={reload}>{t('重新加载')}</button></p>
    : <p role="status">{t('正在读取…')}</p>}</div>;
}

export function CostAndSubmit({ owner, label, kind, extraRelation, lock = 0, lockName = translate('邀答报酬'),
  disabled, busy, setBusy, submit }: {
  owner: string; label: string; kind: 'relation' | 'reason' | 'reply'; extraRelation?: boolean; lock?: number;
  lockName?: string; disabled?: boolean; busy: boolean; setBusy: (value: boolean) => void;
  submit: (version: number) => Promise<void>;
}) {
  const t = useTranslation();
  const quote = useParticipationQuote(true, owner, kind === 'relation' ? 'follow' : kind === 'reason' ? 'start' : 'reply');
  const { rules, cost, available } = quote;
  const [error, setError] = useErrorNotice();
  const sending = useRef(false);
  const extra = extraRelation ? 1 : 0;
  const total = rules && cost ? cost.total + (rules.protocolFee + 1) * extra + lock : null;
  const shortfall = total !== null && available != null ? Math.max(0, total - available) : null;
  const ready = shortfall === 0 && !busy && !disabled;
  async function send() {
    if (!rules || !ready || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await submit(rules.version);
      window.dispatchEvent(new Event('points-refresh'));
    } catch (cause) {
      setError(failure(cause));
      quote.reload();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return <div className="invite-cost">
    {total !== null && cost && rules ? <>
      <div className="reader-row"><strong>{t('本次占用 {0} 点', total)}</strong>
        <span>{available != null ? t('可用 {0} 点', available) : quote.failed ? t('余额暂不可用') : t('正在读取余额…')}</span></div>
      <p className="reader-note">{t('协议费 {0} · 价值投入 {1}', cost.protocol + extra * rules.protocolFee, cost.value + extra)}{cost.review > 0 && t(' · 审核报酬 {0}', cost.review)}{cost.deposit > 0 && t(' · 审核自押 {0}', cost.deposit)}
        {lock > 0 && t(' · 锁定{0} {1}', lockName, lock)}</p>
      {lock > 0 && <p className="reader-note">{t('退回{0}时，发言费用和价值投入仍按原规则处理。', lockName)}</p>}
      {!!shortfall && <p className="invite-warning">{t('还差 {0} 点，余额足够后可手动确认。', shortfall)}</p>}
    </> : !quote.priceError && <p className="reader-note">{t('正在核对发言费用…')}</p>}
    {quote.priceError && <p role="alert">{quote.priceError} <button type="button" onClick={quote.reload}>{t('重试')}</button></p>}
    {quote.failed && <button type="button" onClick={() => window.dispatchEvent(new Event('points-refresh'))}>{t('重查余额')}</button>}
    {error && <p role="alert">{error}</p>}
    <div className="reader-row">
      <span className="reader-note">{t('站内公开 · 操作将记入消息记录')}</span>
      <button type="button" className="reader-primary" disabled={!ready} onClick={() => void send()}>
        {busy ? t('正在提交…') : label}
      </button>
    </div>
  </div>;
}
