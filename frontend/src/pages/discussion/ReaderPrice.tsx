import { useTranslation } from '../../i18n/useTranslation';
import type { useParticipationQuote } from './useParticipationQuote';
import type { ReactNode } from 'react';

interface Props {
  quote: ReturnType<typeof useParticipationQuote>;
  label?: '发布' | '关注' | '取消关注';
  invalid?: boolean;
  summary?: string;
  children?: ReactNode;
}
export default function ReaderPrice({ quote, label = '发布', invalid, summary, children }: Props) {
  const t = useTranslation();
  const { cost, available, missing, eta, priceError, reload, failed, signedIn } = quote;
  const publishing = label === '发布';
  const items = !invalid && cost && <div className="reader-price-items">{[
    t('协议费 {0}', cost.protocol), cost.value && t('价值投入 {0}', cost.value), cost.wager && t('立场投入 {0}', cost.wager),
    cost.review && t('审核报酬预留 {0}', cost.review), cost.deposit && t('审核自押 {0}', cost.deposit),
  ].filter(Boolean).map(item => <span key={item}>{item}</span>)}</div>;
  return <>
    {!invalid && cost && <div className="reader-price">
      <div className="reader-row"><strong>{t('{0}需 {1} 点', t(label), cost.total)}</strong>
        {signedIn && <span>{failed ? t('余额未知') : available == null ? t('正在读取余额') :
          <>{t('可用 {0} 点', available)}{missing === 0 && t(' · 预计剩余 {0} 点', available - cost.total)}</>}</span>}</div>
      {children}
      {!summary && items}
      <details><summary>{summary ?? t('这些点用在哪里？')}</summary>
        {summary && items}
        <p>{t('本次会生成 {0} 条消息{1}。', cost.messages, cost.messages > 1 ? t('（正文和关系各一条）') : '')}{cost.protocol > 0 && t('协议费按条收取，结算时不退。')}
          {publishing && cost.value > 0 && t('每条非表态消息以 1 点支持自身的讨论价值。')}{cost.wager > 0 && t('只有立场投入计入原文的支持或反对。')}{t('投入会锁定，结算时可能获得分配或损失投入。')}</p>
        {(cost.review > 0 || cost.deposit > 0) && <p>{t('正文要接受审核。')}{cost.review > 0 && t('审核报酬预留给参与审核的人。')}
          {cost.deposit > 0 && t('审核自押是你对正文能通过审核的投入，可能损失。')}</p>}
      </details>
      {!!missing && <p className="reader-missing">{t('还差 {0} 点', missing)}{eta && t('，保持页面开启{0}', eta)}{t('。余额足够后仍需手动确认。')}</p>}
    </div>}
    {priceError && <p role="alert">{priceError}{publishing && t('草稿仍可编辑。')} <button className="reader-quiet" type="button" onClick={reload}>{t('重新读取')}</button></p>}
    {failed && <p role="alert">{t('余额读取失败。')}<button type="button" className="reader-quiet"
      onClick={() => window.dispatchEvent(new Event('points-refresh'))}>{t('重试')}</button></p>}
  </>;
}
