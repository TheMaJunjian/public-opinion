import { translate } from '../i18n/messages';
import { relationDisplayName } from '../i18n/relations';
import type { DemoMessage, UnitSelection } from './modelBridge';

const quote = (text: string) => {
  const readable = text.replace(/\s+/g, ' ').trim();
  return readable ? translate('「{0}」', readable.length > 50 ? `${readable.slice(0, 50)}…` : readable) : '';
};

/** The composer names the visible selection; its exact address stays in the selection record. */
export function describeUnit(unit: UnitSelection, message?: DemoMessage): string {
  const ref = unit.reference;
  const part = message?.parts?.find(candidate => candidate.id === ref?.partId);
  const historic = ref?.revision !== undefined && message?.revision !== undefined && ref.revision !== message.revision;
  const content = historic ? '' : part?.type === 'text' ? part.text : part?.type === 'code' ? part.source : part?.type === 'web' ? part.excerpt ?? '' : message?.content ?? '';
  if (unit.selection.kind === 'text' || ref?.range) {
    const text = unit.selection.kind === 'text' ? unit.selection.text : content.slice(ref!.range!.start, ref!.range!.end);
    return translate('{0}片段{1}', part?.type === 'code' ? translate('代码') : part?.type === 'web' ? translate('网页') : translate('正文'), quote(text));
  }
  if (unit.label) return unit.label;
  if (ref?.memberId) return translate('成员消息');
  if (ref?.path?.[0] === 'roles') return ({ members: translate('所含消息'), source: translate('来源消息'), target: translate('目标消息'), parent: translate('所属分类'), member: translate('成员消息') } as Record<string, string>)[String(ref.path[1])] ?? translate('关联消息');
  if (unit.selection.kind === 'edge') return translate('关系连接');
  if (ref?.partId) {
    if (part?.type === 'relation') return translate('{0}关系', relationDisplayName(part.relation));
    if (part?.type === 'display') return translate('显示方式');
    if (part?.type === 'data' || ref.path?.length) return translate('消息信息');
    return `${historic ? translate('历史') : ''}${part?.type === 'code' ? translate('代码') : part?.type === 'web' ? translate('网页内容') : translate('正文')}${quote(content)}`;
  }
  if (ref?.path?.length) return translate('消息信息');
  return translate('{0}消息{1}', historic ? translate('历史') : translate('整条'), quote(content));
}
