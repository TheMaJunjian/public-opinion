import { useState } from 'react';
import { locales, localeIds, type Locale } from '../i18n/locales';
import { setLocale } from '../i18n/messages';
import { useLocale, useTranslation } from '../i18n/useTranslation';

export default function LanguageSwitcher() {
  const current = useLocale();
  const t = useTranslation();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const target = localeIds.find(id => id !== current);

  async function change(next: Locale) {
    setLoading(true);
    setFailed(false);
    try { await setLocale(next); }
    catch { setFailed(true); }
    finally { setLoading(false); }
  }

  if (!target) return null;
  return <>
    {localeIds.length === 2 ? (
      <button className="language-switch" type="button" lang={target} title={locales[target].switchLabel}
        aria-label={locales[target].switchLabel} disabled={loading} aria-busy={loading} onClick={() => change(target)}>
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <circle cx="10" cy="10" r="8.25" /><ellipse cx="10" cy="10" rx="3.6" ry="8.25" /><path d="M2 10h16" />
        </svg>
        {locales[target].name}
      </button>
    ) : (
      <select className="language-switch" value={current} aria-label={t('界面语言')} disabled={loading}
        aria-busy={loading} onChange={event => change(event.target.value as Locale)}>
        {localeIds.map(id => <option key={id} value={id} lang={id}>{locales[id].name}</option>)}
      </select>
    )}
    {failed && <span role="alert">{t('无法加载所选语言，请重试。')}</span>}
  </>;
}
