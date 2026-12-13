import type { useParticipationQuote } from './useParticipationQuote';

interface Props {
  quote: ReturnType<typeof useParticipationQuote>;
  label?: '发布' | '关注' | '取消关注';
  invalid?: boolean;
}
export default function ReaderPrice({ quote, label = '发布', invalid }: Props) {
  const { cost, available, missing, eta, priceError, reload, failed, signedIn } = quote;
  const publishing = label === '发布';
  return <>
    {!invalid && cost && <div className="reader-price">
      <div className="reader-row"><strong>{label}需 {cost.total} 点</strong>
        {signedIn && <span>{failed ? '余额未知' : available == null ? '正在读取余额' : `可用 ${available} 点`}</span>}</div>
      <div className="reader-price-items">{[
        `协议费 ${cost.protocol}`, cost.value && `价值投入 ${cost.value}`, cost.wager && `立场投入 ${cost.wager}`,
        cost.review && `审核报酬预留 ${cost.review}`, cost.deposit && `审核自押 ${cost.deposit}`,
      ].filter(Boolean).map(item => <span key={item}>{item}</span>)}</div>
      <details><summary>这些点用在哪里？</summary>
        <p>本次会生成 {cost.messages} 条消息{cost.messages > 1 ? '（正文和关系各一条）' : ''}，每条收取协议费。{publishing && cost.value > 0 && '每条非表态消息以 1 点支持其讨论价值。'}
          {cost.review > 0 && '有正文时另预留审核报酬，并对审核通过自押。'}投入的点数会锁定，结算时可能获得分配或损失投入。</p>
      </details>
      {!!missing && <p className="reader-missing">还差 {missing} 点{eta && `，保持页面开启${eta}`}。余额足够后仍需手动确认。</p>}
    </div>}
    {priceError && <p role="alert">{priceError}{publishing && '草稿仍可编辑。'} <button className="reader-quiet" type="button" onClick={reload}>重新读取</button></p>}
    {failed && <p role="alert">余额读取失败。<button type="button" className="reader-quiet"
      onClick={() => window.dispatchEvent(new Event('points-refresh'))}>重试</button></p>}
  </>;
}
