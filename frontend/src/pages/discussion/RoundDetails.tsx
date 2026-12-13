import { Link } from 'react-router-dom';
import type { DiscussionBalance } from '@gonglun/core';

function change(amount: number) {
  return `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${Math.abs(amount)} 点`;
}

interface ReceiptProps {
  round: DiscussionBalance;
  dimension: string;
  pro: string;
  con: string;
  simulated: boolean;
}

export function PersonalReceipt({ round, dimension, pro, con, simulated }: ReceiptProps) {
  if (!round.mine) return null;
  const { mine, status, hasPreviousRound } = round;
  const { payout, priorPayout, currentStake } = mine;
  const stake = mine.pro + mine.con;
  const settled = status === 'settled';
  const priorUnknown = hasPreviousRound && stake > currentStake && priorPayout == null;
  return <div className="reader-receipt" role="group" aria-label={`我的${dimension}明细`}>
    <div className="reader-row">
      <strong>{simulated ? '模拟' : '我的'}累计投入 {stake} 点</strong>
      {hasPreviousRound && <span>本轮新增 {currentStake} 点</span>}
    </div>
    <p>{pro} {mine.pro} 点 · {con} {mine.con} 点</p>
    {!settled && priorPayout != null && <p>上轮已分配 {priorPayout} 点。{priorPayout > 0 && '本轮结算时会先撤回。'}</p>}
    {settled && (payout == null ? <p>暂无本轮个人分配记录。</p> : <>
      <dl>
        <div><dt>本轮分配</dt><dd>{payout} 点</dd></div>
        {priorPayout != null && <div><dt>撤回上轮分配</dt><dd>{change(-priorPayout)}</dd></div>}
        {priorPayout != null && <div><dt>本次分配净变动</dt><dd>{change(payout - priorPayout)}</dd></div>}
      </dl>
      {priorUnknown && <p>上轮分配记录不全，无法计算本次净变动。</p>}
      <p>本轮分配{payout === stake ? '与累计投入相同' : `比累计投入${payout > stake ? '多' : '少'} ${Math.abs(payout - stake)} 点`}。
        分配含返还的投入，未计协议费及其他收支。</p>
    </>)}
  </div>;
}

function waitPeriod(ms: number) {
  for (const [step, label] of [[86400000, '天'], [3600000, '小时'], [60000, '分钟']] as const) {
    if (ms % step === 0) return `${ms / step} ${label}`;
  }
  return `${ms / 1000} 秒`;
}

export function SettlementGuide({ round, delay, simulated }: {
  round: DiscussionBalance | null; delay?: number; simulated: boolean;
}) {
  const total = round && round.pro.points + round.con.points;
  const open = !round || round.status === 'open';
  return <details className="reader-settlement">
    <summary>这些点怎么结算？</summary>
    <p>{!!total && `双方共 ${total} 点。`}累计点数高的一方收回投入，再按各笔投入的比例分得另一方的点数。
      平局或只有一方投入时，各自取回投入。协议费不退。</p>
    {!simulated && open && <p>需要有人在工作台付费请求终止结算。
      {delay != null && (delay === 0 ? '按当前规则，请求生效后立即结算。' :
        `按当前规则，请求生效后等待 ${waitPeriod(delay)}，截止前仍可参与。`)}</p>}
    {round?.status === 'waiting' && <p>已经有人请求终止结算，截止前的投入仍计入本轮。</p>}
    <p>同一版本、同一对象和同一维度的下一轮结算，会撤回上轮分配，再按累计投入重算。余额不足时可能产生欠额。</p>
    {!simulated && <Link to="/discussion?example=1" state={{ fromDiscussion: true }}>免费演练两轮结算</Link>}
  </details>;
}
