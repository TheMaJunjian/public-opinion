import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DiscussionBalance, DiscussionPage, DiscussionSide } from '@gonglun/core';
import { discussionDate, personPath } from '../../utils/discussionRoutes';
import { PersonalReceipt, SettlementGuide } from './RoundDetails';

function People({ title, side }: { title: string; side: DiscussionSide }) {
  return <div>
    <strong>{title} · {side.people} 人</strong>
    {!side.people && <p>暂无投入</p>}
    {side.contributors.map(({ id, username, points }, index) => <div className="reader-row" key={id ?? index}>
      {id ? <Link to={personPath(id)}>{username}</Link> : <span>{username}</span>}<span>{points} 点</span></div>)}
    {side.people > side.contributors.length && <p>仅列出投入最多的 {side.contributors.length} 人</p>}
  </div>;
}

function Measure({ title, a, b, unit, pro, con }: {
  title: string; a: number; b: number; unit: string; pro: string; con: string;
}) {
  return <div className="participation-measure">
    <div className="reader-row">
      <span className="reader-pro">{pro} <b>{a}</b> {unit}</span>
      <span>{title}</span>
      <span className="reader-con">{con} <b>{b}</b> {unit}</span>
    </div>
    <div className="participation-bar" data-side={a ? 'pro' : 'con'} aria-hidden="true">
      {a > 0 && <span style={{ flex: a }} />}{b > 0 && <span style={{ flex: b }} />}
    </div>
  </div>;
}

function outcome(totals: DiscussionBalance, pro: string, con: string) {
  const { status, result } = totals;
  if (status === 'settled' && result && result !== 'tie' && (!totals.pro.points || !totals.con.points))
    return '本轮已结算，单边投入已返还';
  if (status === 'settled') return result === 'tie' ? '本轮已结算，双方持平' :
    result ? `本轮已结算，${result === 'pro' ? pro : con}方胜出` : '本轮已结算';
  if (status === 'frozen') return '本轮已冻结';
  const diff = totals.pro.points - totals.con.points;
  const lead = diff === 0 ? '双方点数持平' : `${diff > 0 ? pro : con}方领先 ${Math.abs(diff)} 点`;
  return `${lead} · 尚未结算`;
}

export default function ParticipationPanel({ page, simulated = false }: {
  page: Pick<DiscussionPage, 'stance' | 'value' | 'terms'>; simulated?: boolean;
}) {
  const [value, setValue] = useState(false);
  const totals = value ? page.value : page.stance;
  const [pro, con] = value ? ['有价值', '低价值'] as const : ['支持', '反对'] as const;
  const overlap = totals ? totals.pro.people + totals.con.people - totals.people : 0;
  return <section className="participation-panel reader-card" aria-label="参与情况">
    <div className="participation-switch" role="group" aria-label="统计维度">
      <button type="button" aria-pressed={!value} aria-label="立场" onClick={() => setValue(false)}>
        立场{page.stance?.mine && !simulated && <small>已投入</small>}</button>
      <button type="button" aria-pressed={value} aria-label="讨论价值" onClick={() => setValue(true)}>
        讨论价值{page.value?.mine && !simulated && <small>已投入</small>}</button>
    </div>
    {!totals ? <div className="participation-empty"><h2>还没有人{value ? '评价讨论价值' : '表态'}</h2>
      <p>写下第一条理由，或先看看大家怎么说。</p></div> : <>
      <h2 aria-live="polite">{outcome(totals, pro, con)}</h2>
      {totals.status === 'waiting' && totals.endsAt && <p className="reader-note">预计截止于 {discussionDate(totals.endsAt)}</p>}
      <Measure title="人数" a={totals.pro.people} b={totals.con.people} unit="人" pro={pro} con={con} />
      <Measure title="累计点数" a={totals.pro.points} b={totals.con.points} unit="点" pro={pro} con={con} />
      {overlap > 0 && <p className="reader-note">有 {overlap} 人在双方都投入过，每侧分别去重。</p>}
      <PersonalReceipt round={totals} pro={pro} con={con} dimension={value ? '讨论价值' : '立场'} simulated={simulated} />
      <details className="participation-people" key={value ? 'value' : 'stance'}>
        <summary>查看 {totals.people} 位参与者的投入</summary>
        <div><People title={pro} side={totals.pro} /><People title={con} side={totals.con} /></div>
      </details>
    </>}
    <p className="reader-note">{value ? '这一栏只评价“是否值得讨论”。发言时的价值投入也会计入。' :
      '按本版累计点数结算，人数按账号去重。'}</p>
    <p className="reader-note">{value ? '讨论价值与立场单独统计。' : '结果反映参与者的判断，事实仍需核实。'}</p>
    <SettlementGuide round={totals} delay={page.terms?.settlementDelayMs} simulated={simulated} />
  </section>;
}
