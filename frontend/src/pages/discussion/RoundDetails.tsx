import { translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { Link } from 'react-router-dom';
import type { DiscussionBalance } from '@gonglun/core';
import { pointChange } from '../../utils/discussionRoutes';

interface ReceiptProps {
  round: DiscussionBalance;
  dimension: string;
  pro: string;
  con: string;
  simulated: boolean;
}

export function PersonalReceipt({ round, dimension, pro, con, simulated }: ReceiptProps) {
  const t = useTranslation();
  if (!round.mine) return null;
  const { mine, status, hasPreviousRound } = round;
  const { payout, priorPayout, currentStake } = mine;
  const stake = mine.pro + mine.con;
  const settled = status === 'settled';
  const priorUnknown = hasPreviousRound && stake > currentStake && priorPayout == null;
  return <div className="reader-receipt" role="group" aria-label={t('我的{0}明细', dimension)}>
    <div className="reader-row">
      <strong>{simulated ? t('模拟累计投入 {0} 点', stake) : t('我的累计投入 {0} 点', stake)}</strong>
      {hasPreviousRound && <span>{t('本轮新增 {0} 点', currentStake)}</span>}
    </div>
    <p>{t('{0} {1} 点 · {2} {3} 点', pro, mine.pro, con, mine.con)}</p>
    {!settled && priorPayout != null && <p>{t('上轮已分配 {0} 点。', priorPayout)}{priorPayout > 0 && t('本轮结算时会先撤回。')}</p>}
    {settled && (payout == null ? <p>{t('暂无本轮个人分配记录。')}</p> : <>
      <dl>
        <div><dt>{t('本轮分配')}</dt><dd>{t('{0} 点', payout)}</dd></div>
        {priorPayout != null && <div><dt>{t('撤回上轮分配')}</dt><dd>{pointChange(-priorPayout)}</dd></div>}
        {priorPayout != null && <div><dt>{t('本次分配净变动')}</dt><dd>{pointChange(payout - priorPayout)}</dd></div>}
      </dl>
      {priorUnknown && <p>{t('上轮分配记录不全，无法计算本次净变动。')}</p>}
      <p>{t('本轮分配{0}。 分配含返还的投入，未计协议费及其他收支。', payout === stake ? t('与累计投入相同') : t('比累计投入{0} {1} 点', payout > stake ? t('多') : t('少'), Math.abs(payout - stake)))}</p>
    </>)}
  </div>;
}

function waitPeriod(ms: number) {
  if (ms % 86400000 === 0) return translate('{0} 天', ms / 86400000);
  for (const [step, label] of [[3600000, translate('小时')], [60000, translate('分钟')]] as const) {
    if (ms % step === 0) return `${ms / step} ${label}`;
  }
  return translate('{0} 秒', ms / 1000);
}

export function SettlementGuide({ round, delay, simulated }: {
  round: DiscussionBalance | null; delay?: number; simulated: boolean;
}) {
  const t = useTranslation();
  const total = round && round.pro.points + round.con.points;
  const open = !round || round.status === 'open';
  return <details className="reader-settlement">
    <summary>{t('这些点怎么结算？')}</summary>
    <p>{!!total && t('双方共 {0} 点。', total)}{t('累计点数高的一方收回投入，再按各笔投入的比例分得另一方的点数。 平局或只有一方投入时，各自取回投入。协议费不退。')}</p>
    {!simulated && open && <p>{t('需要有人在工作台付费请求终止结算。')}{delay != null && (delay === 0 ? t('按当前规则，请求生效后立即结算。') :
        t('按当前规则，请求生效后等待 {0}，截止前仍可参与。', waitPeriod(delay)))}</p>}
    {round?.status === 'waiting' && <p>{t('已经有人请求终止结算，截止前的投入仍计入本轮。')}</p>}
    <p>{t('同一版本、同一对象和同一维度的下一轮结算，会撤回上轮分配，再按累计投入重算。余额不足时可能产生欠额。')}</p>
    {!simulated && <Link to="/discussion?example=1" state={{ fromDiscussion: true }}>{t('免费演练两轮结算')}</Link>}
  </details>;
}
