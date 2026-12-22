import { translate } from '../../../i18n/messages';
import type { ReaderPreview } from '../../../context/ReaderGraphContext';
import type { Message, Relation, User } from '../../../types';
import { convertMessagesToDemoModel } from '../../../utils/modelBridge';
import { responsePlan } from '../../discussion/responsePlan';

/** Build only the extra display rows. Opening the graph must work before the
 * author has enough points and never send draft text to a preview endpoint. */
export function readerPreviewRows(preview: ReaderPreview, createdBy: User) {
  const key = `preview:${crypto.randomUUID()}`;
  const common = { createdBy, createdAt: new Date().toISOString(), revision: 1 };
  const text: Message | undefined = preview.content ? { ...common, id: key + '-text', kind: 'TEXT',
    spending: { protocol: preview.protocolFee, wager: 0, recommendation: 1 },
    content: preview.content, contentType: 'TEXT', parts: [{ id: 'body', type: 'text', text: preview.content }] } : undefined;
  const plan = responsePlan(preview.action, { id: preview.target, revision: preview.revision }, text?.id, preview.points);
  const relation: Relation = { ...common, id: key + '-link', ...plan, sourceMessageId: text?.id ?? null,
    spending: { protocol: preview.protocolFee, wager: 'wager' in plan ? plan.wager : 0,
      recommendation: 'recommendation' in plan ? plan.recommendation : 0 } };
  const relations = [relation];
  const ids = text ? [text.id, relation.id] : [relation.id];
  const stance = !text && (preview.action === 'agree' || preview.action === 'disagree')
    ? { id: relation.id, label: translate('待发布 · {0} {1} 点', preview.action === 'agree' ? translate('支持') : translate('反对'), preview.points) } : undefined;
  const { messages, edges } = convertMessagesToDemoModel(text ? [text] : [], relations);
  return { messages: messages.map(row => ({ ...row, readerPreview: true })), edges, relations, ids, stance,
    // A stance without a written reason is attached to the original card.
    pins: [...ids, preview.target] };
}
