import { useTranslation } from '../../i18n/useTranslation';
import { rewardShares } from '@gonglun/core';

/** Show exactly where this member's points go, including a partial funding round. */
export default function RewardAllocation({ amount, count, previous = 0 }: {
  amount: number; count: number; previous?: number;
}) {
  const t = useTranslation();
  const shares = rewardShares(amount, count, previous);
  return <div className="invite-allocation">
    <p className="reader-note">{t('按题号均分，余点依次分配。后续出资接着分，不改变已分配的份额。')}</p>
    <ol aria-label={t('我出资的分配')}>{shares.map((share, i) => <li key={i}>{t('第 {0} 问 ', i + 1)}<strong>{t('{0} 点', share)}</strong>
    </li>)}</ol>
  </div>;
}
