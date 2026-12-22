import { getLocale, systemLabel, translate } from '../i18n/messages';
import type { PointTransaction, PointTransactionMessage } from '../types';

/** Moderation may remove nested metadata while preserving the ledger source. */
export function transactionReferences(tx:PointTransaction):PointTransactionMessage[]{
  if(tx.messages?.length)return tx.messages;
  const data=tx.data,sourceId=tx.messageId??(typeof data?.messageId==='string'?data.messageId:undefined);
  return sourceId?[{messageId:sourceId,messageRevision:tx.messageRevision,
    messageType:typeof data?.messageType==='string'?data.messageType:translate('消息'),
    scopeMessageId:typeof data?.scopeMessageId==='string'?data.scopeMessageId:'root',
    roundId:typeof data?.roundId==='string'?data.roundId:undefined}]:[];
}

export function transactionSummaryQuery(tx:PointTransaction){
  if(tx.type==='USAGE_REWARD'&&typeof tx.data?.day==='string')return {mode:'summary' as const,day:tx.data.day,limit:1};
  if(tx.operationId)return {mode:'summary' as const,operationId:tx.operationId,limit:1};
  const messageId=transactionReferences(tx)[0]?.messageId;
  return messageId?{mode:'summary' as const,messageId,limit:1}:undefined;
}

export const signedPoints=(amount:number)=>`${amount>=0?'+':''}${amount.toLocaleString(getLocale())}`;
export const balanceChange=(entry:PointTransaction)=>`${(entry.balanceAfter-entry.amount).toLocaleString(getLocale())} → ${entry.balanceAfter.toLocaleString(getLocale())}`;
export const transactionAssetChange=(tx:PointTransaction)=>tx.amount+(tx.lockedDelta??Number(tx.data?.lockedDelta??0));
export const lockedChangeLabel=(delta:number)=>delta?translate('{0} {1} 点', delta>0?translate('锁定'):translate('锁定减少'), Math.abs(delta).toLocaleString(getLocale())):translate('无变化');

/** Only complete groups can distinguish returned principal from settlement profit/loss. */
export function wagerSettlementSummary(tx:PointTransaction,complete=false){
  if(!complete&&!tx.operationId&&!tx.entries&&tx.type!=='MESSAGE_GROUP')return undefined;
  const entries=tx.entries??tx.reasonDetails??[tx];
  let principal=0,payout=0,adjustment=0;
  for(const entry of entries){
    const reason=entry.reason??('data' in entry?String(entry.data?.reason??''):'');
    if(reason==='结束对赌锁定')principal-=entry.lockedDelta??0;
    else if(['平局退还本金','单边胜出退还本金','胜方按出资比例分配'].includes(reason))payout+=entry.amount;
    else if(['撤回先前对赌分配','恢复先前对赌本金'].includes(reason))adjustment+=entry.amount+(entry.lockedDelta??0);
  }
  return principal>0?{principal,payout,adjustment,net:payout-principal+adjustment}:undefined;
}

export const settlementResultLabel=(net:number)=>net<0?translate('对赌结算净损失'):net>0?translate('对赌结算净收益'):translate('对赌结算持平');
export const pointsReasonLabel=(reason:string)=>reason==='结束对赌锁定'?translate('对赌本金结算'):systemLabel(reason);

export function transactionReasonBreakdown(tx: PointTransaction) {
  if (tx.type === 'USAGE_REWARD' || ['使用公论计时奖励','每日刷新等待补发','使用奖励汇总','使用公论计时贡献','使用贡献汇总']
    .includes(tx.reason ?? String(tx.data?.reason ?? ''))) return [];
  const entries = tx.entries ?? tx.reasonDetails ?? (tx.reason || typeof tx.data?.reason === 'string' ? [tx] : []);
  const groups = new Map<string, { reason: string; entryCount: number; amount: number; lockedDelta: number }>();
  for (const entry of entries) {
    const reason = entry.reason ?? ('data' in entry ? String(entry.data?.reason ?? '收支记录') : '收支记录');
    const lockedDelta = entry.lockedDelta ?? 0;
    // A payment and its refund must stay visible even when their net is zero.
    const key = JSON.stringify([reason, Math.sign(entry.amount), Math.sign(lockedDelta)]);
    const group = groups.get(key) ?? { reason, entryCount: 0, amount: 0, lockedDelta: 0 };
    group.entryCount++; group.amount += entry.amount; group.lockedDelta += lockedDelta;
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function pointsReasonExplanation(reason: string): string | undefined {
  const explanations: Record<string, string> = {
    '协议费': translate('发布正文或关系消息所收取的协议费用。'),
    '对赌锁定': translate('立场投入（含消息自押）转入锁定，随对应的真假或价值结算处理。'),
    '价值投入': translate('消息的价值投入，按发生时的规则计入运营资金。'),
    '审核费冻结': translate('预留审核参与报酬，未使用的预算在审核结算时退还。'),
    '审核自押冻结': translate('发布或申请复核时的审核自押，按对应立场参与审核结算。'),
    '审核押注冻结': translate('参与审核时提交的立场押注，转入审核押注池。'),
    '审核费支付': translate('释放已锁定的审核报酬预算，用于支付报酬及退还剩余预算。'),
    '审核参与报酬': translate('参加审核获得的报酬，不随所选立场的输赢变化。'),
    '未使用审核费退还': translate('审核报酬预算的未使用部分退回可用余额。'),
    '审核押注解除锁定': translate('结算时移出审核押注池；实际到账另列结算记录。'),
    '审核自押解除锁定': translate('结算时移出审核自押；实际到账另列结算记录。'),
    '审核押注结算': translate('按审核结论和对应投入计算的结算到账。'),
    '结束对赌锁定': translate('结算时扣除锁定本金，不代表退回可用余额。胜方或平局的到账另列，输掉的本金不退回。'),
    '平局退还本金': translate('双方投入相同，退回本金，结算无盈亏。'),
    '单边胜出退还本金': translate('没有反方投入，退回本金，结算无额外收益。'),
    '胜方按出资比例分配': translate('结算到账包含本金和分得的反方投入；到账减去本金才是净收益。'),
    '撤回先前对赌分配': translate('重新结算前撤回上次的结算到账。'),
    '恢复先前对赌本金': translate('重新结算前恢复上次已结算的本金锁定。'),
    '历史消息真假补扣': translate('为历史消息补齐当时要求的真假投入，并转入锁定。'),
    '旧消息最低投入补扣': translate('为旧消息补齐最低投入，并按对应立场锁定。'),
  };
  return explanations[reason];
}
