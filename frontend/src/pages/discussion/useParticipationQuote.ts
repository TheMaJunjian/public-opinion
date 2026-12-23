import { translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { useEffect, useState } from 'react';
import { participationCost, type Participation } from '@gonglun/core';
import { api } from '../../api';
import { useReaderPoints } from '../../components/readerPoints';
import { priceRules, waitText, type PriceRules } from './participation';

/** Only fetch when the user opens an action. The navbar owns the balance clock. */
export function useParticipationQuote(open: boolean, owner: string | undefined, action: Participation | 'follow',
  terms?: PriceRules, hasReason = false, points = 1) {
  const currentVersion = terms?.version;
  const balance = useReaderPoints(open ? owner : undefined);
  const [verified, setRules] = useState<PriceRules>();
  const [lastQuote, setLastQuote] = useState<PriceRules>();
  const [refresh, setRefresh] = useState(0);
  const t = useTranslation();
  const [priceFailed, setPriceFailed] = useState(false);
  const priceError = priceFailed ? t('暂时无法获取收费规则。') : '';
  function reload() { setRules(undefined); setRefresh(n => n + 1); }
  useEffect(() => {
    setRules(undefined); setPriceFailed(false);
    if (!open) return;
    let current = true;
    api.getCurrentRules().then(priceRules).then(data => {
      if (currentVersion != null && data.version < currentVersion) throw new Error(translate('收费规则版本过旧'));
      if (current) { setRules(data); setLastQuote(data); }
    })
      .catch(() => { if (current) setPriceFailed(true); });
    return () => { current = false; };
  }, [open, refresh, owner, currentVersion]);

  const rules = verified && (currentVersion == null || verified.version >= currentVersion) ? verified : undefined;
  const cost = rules && participationCost(action, hasReason, points, rules);
  const available = balance?.failed ? null : balance?.available;
  const missing = cost && available != null ? Math.max(0, cost.total - available) : null;
  const eta = missing ? waitText(missing, balance?.timer ?? null) : '';
  // A closed action can still show its latest known price, but only a fresh
  // verification for the active action may authorize the next submission.
  const prices = lastQuote && (!terms || lastQuote.version >= terms.version) ? lastQuote : terms;
  return { rules, prices, cost, available, missing, eta, priceError, reload, failed: balance?.failed, signedIn: !!owner };
}
