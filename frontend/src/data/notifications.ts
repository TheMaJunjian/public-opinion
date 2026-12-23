import { sourceLocale } from '../i18n/locales';
import { getLocale, systemLabel, translate } from '../i18n/messages';
import type {NotificationItem} from '@gonglun/core';

/** Transient router state, never part of a permalink or shared invitation. */
export type ReplyNotice = {
  owner: string; id: number; relation: string; relationRevision: number; target: string;
  reply: NonNullable<NotificationItem['discussionReply']>; visit: number;
};

// A visited discussion can stay mounted behind a different history entry.
// Target the active entry only, preserving its composer and its Back destination.
type Reveal = (notice?: ReplyNotice) => void;
const readers = new Map<string, Reveal>();
export function registerReplyReader(key: string, reveal: Reveal) {
  readers.set(key, reveal);
  return () => { if (readers.get(key) === reveal) readers.delete(key); };
}
export function revealCurrentReply(key: string, notice?: ReplyNotice) {
  const reveal = readers.get(key);
  if (!reveal) return false;
  reveal(notice);
  return true;
}

export const NOTIFICATIONS_CHANGED = 'gonglun:notifications-changed';
export const NOTIFICATIONS_STORAGE_KEY = 'gonglun:notifications-refresh';
export function refreshNotifications() {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  try { localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, `${Date.now()}:${Math.random()}`); } catch { /* Same-tab refresh still works. */ }
}

export function groupNotifications(items: NotificationItem[]) {
  const groups = new Map<string, NotificationItem[]>();
  for (const item of [...items].sort((a, b) => b.id - a.id)) {
    const group = groups.get(item.kind) ?? [];
    group.push(item); groups.set(item.kind, group);
  }
  return [...groups.values()];
}

/** The server keeps the action that was recorded at delivery. Only parse
 * these generated invitation labels, never the excerpts or actor names. */
export function notificationAction(item: Pick<NotificationItem, 'action' | 'invitationId'>) {
  const { action } = item;
  if (!item.invitationId || getLocale() === sourceLocale) return systemLabel(action);
  const match = /^(回应了|补答了|对)?第 (\d+(?:、\d+)*) 问(提出了异议|报酬已(支付|退回) (\d+) 点)?$/.exec(action);
  if (!match) return systemLabel(action);
  const [, verb, list, suffix, outcome, amount] = match;
  const multiple = list.includes('、');
  const numbers = list.split('、').join(translate('、'));
  if (verb === '回应了' && !suffix) return translate(multiple ? '回应了以下问题：{0}' : '回应了第 {0} 问', numbers);
  if (verb === '补答了' && !suffix) return translate(multiple ? '补答了以下问题：{0}' : '补答了第 {0} 问', numbers);
  if (verb === '对' && suffix === '提出了异议') return translate(multiple ? '对以下问题提出了异议：{0}' : '对第 {0} 问提出了异议', numbers);
  if (!verb && outcome === '支付') return translate(multiple ? '以下问题的报酬已支付 {1} 点：{0}' : '第 {0} 问报酬已支付 {1} 点', numbers, amount);
  if (!verb && outcome === '退回') return translate(multiple ? '以下问题的报酬已退回 {1} 点：{0}' : '第 {0} 问报酬已退回 {1} 点', numbers, amount);
  return action;
}

export function notificationTypeLabel(kind: string): string {
  const labels: Record<string, string> = {
    'invite-response': translate('请回应'), 'invite-support': translate('共同出资'), 'invite-accept': translate('回应承诺'),
    'invite-decline': translate('婉拒邀请'), 'invite-dispute': translate('履约异议'), 'invite-close': translate('邀请结算'),
    reply: translate('回复'), reference: translate('引用'), annotation: translate('注释'), evidence: translate('证据'), correct: translate('更正'), amend: translate('修改'),
    notify: translate('明确通知'), agree: translate('赞同'), disagree: translate('反对'), recommend: translate('推荐'), tag: translate('标注'),
    'member-of': translate('成员加入'), updated: translate('正文更新'), message: translate('新消息'),
    fulfill: translate('委托完成'), terminate: translate('结算截止'), wager: translate('结算结果'), reversal: translate('结果调整'),
    delegation: translate('委托报酬'), penalty: translate('评价处罚'), operations: translate('运营分配'), grant: translate('贡献点发放'), distribution: translate('贡献点分配'),
    classify: translate('分类'), summary: translate('总结'), merge: translate('归并'), arrange: translate('排列'), proposal: translate('提案'),
    'review-result':translate('审核结果'),'review-reopened':translate('重新审核'),'review-financial':translate('审核资金'),'review-vote':translate('审核判断'),
  };
  return labels[kind] ?? translate('其他消息');
}

/** Navigation leaves the current workbench mounted and never changes its composer selections. */
export function notificationPath(item: NotificationItem, pathname: string, search = '') {
  if (item.invitationId) {
    const number = item.invitationItemNumber;
    return '/invitations/' + encodeURIComponent(item.invitationId) +
      (number && Number.isSafeInteger(number) && number > 0 ? '?item=' + number : '');
  }
  const path = /^\/messages(?:\/|$)/.test(pathname) ? pathname : '/messages';
  const params = new URLSearchParams(path === pathname ? search : '');
  for (const key of [...params.keys()]) if (key.startsWith('notification')) params.delete(key);
  params.set('notification', String(item.id));
  params.set('notificationSource', item.navigationId ?? item.sourceId);
  params.set('notificationTarget', item.targetId);
  params.set('notificationRequest', `${Date.now()}:${Math.random()}`);
  if(item.reviewTarget){
    params.set('notificationSource',item.reviewTarget.messageId);
    params.set('notificationTarget',item.reviewTarget.messageId);
    params.set('notificationReviewRevision',String(item.reviewTarget.revision));
  }
  if (item.roundId) {
    params.set('notificationTarget', item.settlementTargetId ?? item.targetId);
    params.set('notificationRound', item.roundId);
    params.set('notificationSettlement', item.settlementType ?? 'TRUTH');
  }
  return `${path}?${params}`;
}
