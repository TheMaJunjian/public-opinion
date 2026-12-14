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
  const { cost, available, missing, eta, priceError, reload, failed, signedIn } = quote;
  const publishing = label === '发布';
  const items = !invalid && cost && <div className="reader-price-items">{[
    `协议费 ${cost.protocol}`, cost.value && `价值投入 ${cost.value}`, cost.wager && `立场投入 ${cost.wager}`,
    cost.review && `审核报酬预留 ${cost.review}`, cost.deposit && `审核自押 ${cost.deposit}`,
  ].filter(Boolean).map(item => <span key={item}>{item}</span>)}</div>;
  return <>
    {!invalid && cost && <div className="reader-price">
      <div className="reader-row"><strong>{label}需 {cost.total} 点</strong>
        {signedIn && <span>{failed ? '余额未知' : available == null ? '正在读取余额' :
          <>可用 {available} 点{missing === 0 && ` · 预计剩余 ${available - cost.total} 点`}</>}</span>}</div>
      {children}
      {!summary && items}
      <details><summary>{summary ?? '这些点用在哪里？'}</summary>
        {summary && items}
        <p>本次会生成 {cost.messages} 条消息{cost.messages > 1 ? '（正文和关系各一条）' : ''}。{cost.protocol > 0 && '协议费按条收取，结算时不退。'}
          {publishing && cost.value > 0 && '每条非表态消息以 1 点支持自身的讨论价值。'}{cost.wager > 0 && '只有立场投入计入原文的支持或反对。'}
          投入会锁定，结算时可能获得分配或损失投入。</p>
        {(cost.review > 0 || cost.deposit > 0) && <p>正文要接受审核。{cost.review > 0 && '审核报酬预留给参与审核的人。'}
          {cost.deposit > 0 && '审核自押是你对正文能通过审核的投入，可能损失。'}</p>}
      </details>
      {!!missing && <p className="reader-missing">还差 {missing} 点{eta && `，保持页面开启${eta}`}。余额足够后仍需手动确认。</p>}
    </div>}
    {priceError && <p role="alert">{priceError}{publishing && '草稿仍可编辑。'} <button className="reader-quiet" type="button" onClick={reload}>重新读取</button></p>}
    {failed && <p role="alert">余额读取失败。<button type="button" className="reader-quiet"
      onClick={() => window.dispatchEvent(new Event('points-refresh'))}>重试</button></p>}
  </>;
}
