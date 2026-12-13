import { useEffect, useState } from 'react';
import { participationCost, type Participation } from '@gonglun/core';
import { api } from '../../api';
import { useReaderPoints } from '../../components/readerPoints';
import { priceRules, waitText, type PriceRules } from './participation';

/** Only fetch when the user opens an action. The navbar owns the balance clock. */
export function useParticipationQuote(open: boolean, owner: string | undefined, action: Participation | 'follow',
  hasReason = false, points = 1) {
  const balance = useReaderPoints(open ? owner : undefined);
  const [rules, setRules] = useState<PriceRules>();
  const [refresh, setRefresh] = useState(0);
  const [priceError, setPriceError] = useState('');
  function reload() { setRules(undefined); setRefresh(n => n + 1); }
  useEffect(() => {
    setRules(undefined); setPriceError('');
    if (!open) return;
    let current = true;
    api.getCurrentRules().then(priceRules).then(data => { if (current) setRules(data); })
      .catch(() => { if (current) setPriceError('暂时无法获取收费规则。'); });
    return () => { current = false; };
  }, [open, refresh, owner]);

  const cost = rules && participationCost(action, hasReason, points, rules);
  const available = balance?.failed ? null : balance?.available;
  const missing = cost && available != null ? Math.max(0, cost.total - available) : null;
  const eta = missing ? waitText(missing, balance?.timer ?? null) : '';
  return { rules, cost, available, missing, eta, priceError, reload, failed: balance?.failed, signedIn: !!owner };
}
