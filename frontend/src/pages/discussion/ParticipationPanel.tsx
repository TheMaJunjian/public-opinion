import { systemLabel, translate } from '../../i18n/messages';
import { useLocale, useTranslation } from '../../i18n/useTranslation';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DiscussionBalance, DiscussionPage, DiscussionSide } from '@gonglun/core';
import { discussionDate, personPath } from '../../utils/discussionRoutes';
import { PersonalReceipt, SettlementGuide } from './RoundDetails';

function People({ title, side, simulated }: { title: string; side: DiscussionSide; simulated: boolean }) {
  const t = useTranslation();
  return <div>
    <strong>{t('{0} · {1} 人', title, side.people)}</strong>
    {!side.people && <p>{t('暂无投入')}</p>}
    {side.contributors.map(({ id, username, points }, index) => <div className="reader-row" key={id ?? index}>
      {id ? <Link to={personPath(id)}>{username}</Link> : <span>{simulated ? systemLabel(username) : username}</span>}<span>{t('{0} 点', points)}</span></div>)}
    {side.people > side.contributors.length && <p>{t('仅列出投入最多的 {0} 人', side.contributors.length)}</p>}
  </div>;
}

function Measure({ title, a, b, unit, pro, con }: {
  title: string; a: number; b: number; unit: string; pro: string; con: string;
}) {
  const suffix = useLocale() === 'zh-CN' ? unit : '';
  return <div className="participation-measure">
    <div className="reader-row">
      <span className="reader-pro">{pro} <b>{a}</b> {suffix}</span>
      <span>{title}</span>
      <span className="reader-con">{con} <b>{b}</b> {suffix}</span>
    </div>
    <div className="participation-bar" data-side={a ? 'pro' : 'con'} aria-hidden="true">
      {a > 0 && <span style={{ flex: a }} />}{b > 0 && <span style={{ flex: b }} />}
    </div>
  </div>;
}

function outcome(totals: DiscussionBalance, pro: string, con: string) {
  const { status, result } = totals;
  if (status === 'settled' && result && result !== 'tie' && (!totals.pro.points || !totals.con.points))
    return translate('本轮已结算，单边投入已返还');
  if (status === 'settled') return result === 'tie' ? translate('本轮已结算，双方持平') :
    result ? translate('本轮已结算，{0}方胜出', result === 'pro' ? pro : con) : translate('本轮已结算');
  if (status === 'frozen') return translate('本轮已冻结');
  const diff = totals.pro.points - totals.con.points;
  const lead = diff === 0 ? translate('双方点数持平') : translate('{0}方领先 {1} 点', diff > 0 ? pro : con, Math.abs(diff));
  return translate('{0} · 尚未结算', lead);
}

export default function ParticipationPanel({ page, simulated = false }: {
  page: Pick<DiscussionPage, 'stance' | 'value' | 'terms'>; simulated?: boolean;
}) {
  const t = useTranslation();
  const [value, setValue] = useState(false);
  const totals = value ? page.value : page.stance;
  const [pro, con] = value ? [t('有价值'), t('低价值')] as const : [t('支持'), t('反对')] as const;
  const overlap = totals ? totals.pro.people + totals.con.people - totals.people : 0;
  return <section className="participation-panel reader-card" aria-label={t('参与情况')}>
    <div className="participation-switch" role="group" aria-label={t('统计维度')}>
      <button type="button" aria-pressed={!value} aria-label={t('立场')} onClick={() => setValue(false)}>{t('立场')}{page.stance?.mine && !simulated && <small>{t('已投入')}</small>}</button>
      <button type="button" aria-pressed={value} aria-label={t('讨论价值')} onClick={() => setValue(true)}>{t('讨论价值')}{page.value?.mine && !simulated && <small>{t('已投入')}</small>}</button>
    </div>
    {!totals ? <div className="participation-empty"><h2>{t('还没有人{0}', value ? t('评价讨论价值') : t('表态'))}</h2>
      <p>{t('写下第一条理由，或先看看大家怎么说。')}</p></div> : <>
      <h2 aria-live="polite">{outcome(totals, pro, con)}</h2>
      {totals.status === 'waiting' && totals.endsAt && <p className="reader-note">{t('预计截止于 {0}', discussionDate(totals.endsAt))}</p>}
      <Measure title={t('人数')} a={totals.pro.people} b={totals.con.people} unit={t('人')} pro={pro} con={con} />
      <Measure title={t('累计点数')} a={totals.pro.points} b={totals.con.points} unit={t('点')} pro={pro} con={con} />
      {overlap > 0 && <p className="reader-note">{t('有 {0} 人在双方都投入过，每侧分别去重。', overlap)}</p>}
      <PersonalReceipt round={totals} pro={pro} con={con} dimension={value ? t('讨论价值') : t('立场')} simulated={simulated} />
      <details className="participation-people" key={value ? 'value' : 'stance'}>
        <summary>{t('查看 {0} 位参与者的投入', totals.people)}</summary>
        <div><People simulated={simulated} title={pro} side={totals.pro} /><People simulated={simulated} title={con} side={totals.con} /></div>
      </details>
    </>}
    <p className="reader-note">{value ? t('这一栏只评价“是否值得讨论”。发言时的价值投入也会计入。') :
      t('按本版累计点数结算，人数按账号去重。')}</p>
    <p className="reader-note">{value ? t('讨论价值与立场单独统计。') : t('结果反映参与者的判断，事实仍需核实。')}</p>
    <SettlementGuide round={totals} delay={page.terms?.settlementDelayMs} simulated={simulated} />
  </section>;
}
