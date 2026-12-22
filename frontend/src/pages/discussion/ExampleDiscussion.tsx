import { systemLabel } from '../../i18n/messages';
import { useLocale, useTranslation } from '../../i18n/useTranslation';
import { locales } from '../../i18n/locales';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { pointChange } from '../../utils/discussionRoutes';
import ParticipationPanel from './ParticipationPanel';
import { choices, exampleValue, rehearse, type Choice, type Stage } from './exampleSettlement';

const voices = [
  ['林然', '支持', '上个月有三次例会只是在轮流读周报，提前写下来就够了。'],
  ['小齐', '反对', '取消例会可能拖慢跨组决策。建议保留每周一次、十五分钟的协调时间。'],
  ['陈果', '支持', '可以试四周，再比较开会时长和跨组问题等待时间。'],
  ['阿余', '支持', '如果紧急问题可以随时发起短会，我赞成。'],
] as const;

function Distribution({ distribution }: { distribution: NonNullable<ReturnType<typeof rehearse>['last']> }) {
  const t = useTranslation();
  return <details className="reader-settlement">
    <summary>{t('这 {0} 点怎么分？', distribution.total)}</summary>
    <table aria-label={t('模拟分配明细')}>
      <thead><tr><th>{t('参与者')}</th><th>{t('立场')}</th><th>{t('投入')}</th><th>{t('分配')}</th></tr></thead>
      <tbody>{distribution.rows.map(({ username, direction, points, payout }) =>
        <tr key={username}><th scope="row">{systemLabel(username)}</th>
          <td>{direction === 'pro' ? t('支持') : t('反对')}</td><td>{t('{0} 点', points)}</td><td>{t('{0} 点', payout)}</td></tr>)}</tbody>
    </table>
    <p>{distribution.result === 'tie' ? t('两边投入相同，每人取回自己的投入。') :
      t('按胜方每笔投入的比例分配。先给整数部分，剩下的点数依次给小数部分最大的人，每笔最多再分 1 点。')}</p>
  </details>;
}

/** A self-contained example. Its controls have no command or account dependencies. */
export default function ExampleDiscussion() {
  const t = useTranslation();
  const locale = useLocale();
  const [choice, setChoice] = useState<Choice>();
  const [stage, setStage] = useState<Stage>(0);
  const trial = useRef<HTMLElement>(null);
  const { stance, cost, first, second, last } = rehearse(choice, stage);
  const agree = choice?.direction === 'pro';
  function choose(option?: Choice) { setChoice(option); setStage(0); }
  useLayoutEffect(() => {
    if (!stage || !trial.current) return;
    // Closing the previous table can put the new total above the viewport
    // and remove the button that held focus. Keep the new split within reach.
    trial.current.querySelector('summary')?.focus();
    trial.current.scrollIntoView({ block: 'nearest' });
  }, [stage]);
  return <div className="discussion-grid">
    <article className="reader-card discussion-original">
      <div className="reader-byline"><strong>{t('互动示例')}</strong><span>{t('仅在本页模拟，不发布、不扣点')}</span></div>
      <h1>{t('周五下午要不要取消组内例会？')}</h1>
      <p className="discussion-body">{t('小周提议把周五下午留给专注工作，先试行四周。')}</p>
      <section ref={trial} className="reader-trial" aria-label={t('模拟表态')}>
        <div className="reader-row">
          <h2>{second ? t('第二轮 · 结果反转') : first ? t('第一轮 · 查看分配') : t('试着表个态')}</h2>
          <button className="reader-quiet" type="button" disabled={!choice} onClick={() => choose()}>{t('重置')}</button>
        </div>
        <div className="reader-actions">
          {choices.map(option => <button type="button" key={option.direction + option.points}
            data-action={option.direction === 'pro' ? 'agree' : 'disagree'}
            aria-pressed={choice === option} onClick={() => choose(option)}>{t('{0} {1} 点', option.direction === 'pro' ? t('支持') : t('反对'), option.points)}</button>)}
        </div>
        {!cost || !choice ? <p className="reader-note">{t('开始时有 3 人支持、1 人反对，累计点数却是 10 比 15。 选一个立场，看看谁能分到点数。支持 5 点可以试试平局。')}</p> : <>
          <div className="reader-trial-result" role="status">
            <p>{second ? t('{0}向{1}方投入了 12 点。即使你没有再投入，第二轮也会先撤回第一轮分配，再按累计点数重算。', t('小周'), agree ? t('反对') : t('支持')) :
              first ? (first.result === 'tie' ? t('双方各 15 点，退回你的投入，协议费不退。') :
                t('{0}方胜出。你分到的 {1} 点中，有 {2} 点是你原来的投入。', agree ? t('支持') : t('反对'), first.payout, choice.points)) :
                t('支持 {0} 点，反对 {1} 点。试试现在结算会怎样。', stance.pro.points, stance.con.points)}</p>
            <dl>
              <div><dt>{t('投入 {0} 点 ＋ 协议费 {1} 点', choice.points, cost.protocol)}</dt><dd>{pointChange(-cost.total)}</dd></div>
              {first && <div><dt>{t('第一轮分配')}</dt><dd>{pointChange(first.payout)}</dd></div>}
              {second && first && <>
                <div><dt>{t('第二轮撤回')}</dt><dd>{pointChange(-first.payout)}</dd></div>
                <div><dt>{t('第二轮分配')}</dt><dd>{pointChange(second.payout)}</dd></div>
              </>}
              <div><dt>{t('模拟累计变化')}</dt><dd>{pointChange((last?.payout ?? 0) - cost.total)}</dd></div>
            </dl>
          </div>
          {last && <Distribution key={stage} distribution={last} />}
          {!second ? <button className="reader-primary" type="button" onClick={() => setStage(first ? 2 : 1)}>
            {first ? t('再看下一轮') : t('模拟结算')}</button> :
            <p className="reader-note">{t('同一条发言可以有多轮结算。换个选项，从第一轮再试一次。')}</p>}
        </>}
      </section>
    </article>
    <aside className="discussion-aside"><ParticipationPanel key={`${choice?.direction}${choice?.points}${stage}`}
      page={{ stance, value: exampleValue }} simulated /></aside>
    <section className="reader-card discussion-body-area">
      <h2>{t('他们的理由')}</h2>
      {voices.map(([name, opinion, text]) => <article key={name} className="discussion-response" data-kind={opinion === '支持' ? 'agree' : 'disagree'}>
        <div className="reader-byline"><strong>{t(name)}</strong><span>{t(opinion)}</span></div><p>{t(text)}</p>
      </article>)}
      <div className="reader-actions">
        <Link className="reader-primary" to="/discussion?new=1" state={{ fromDiscussion: true }}>{t('起草自己的讨论')}</Link>
        <a className="reader-quiet" href={locales[locale].demo} target="_blank" rel="noopener noreferrer">{t('产品演示')} ↗</a>
      </div>
    </section>
  </div>;
}
