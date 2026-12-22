import { translate } from '../../i18n/messages';
import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { hasReviewContext, REVIEW_CONTEXT_RELATION, reviewContextOf, sameReviewContext, type ReviewContext } from '@gonglun/core';
import { displayDependencyIds } from '../../utils/displayDependency';
import type { DemoMessage, UnitSelection } from '../../utils/modelBridge';
import { mergeUnits } from './model/selection';

export interface BulkMessageSelection {
  canAdd: (message: DemoMessage) => boolean;
  add: (messages: readonly DemoMessage[]) => void;
}

export function useBulkMessageSelection(
  sourceUnits: UnitSelection[], setDraftUnits: Dispatch<SetStateAction<UnitSelection[]>>,
  reviewContext: ReviewContext | undefined,
) {
  const [enabled, setEnabled] = useState(false);
  const [notice, setNotice] = useState('');
  const selection = useMemo<BulkMessageSelection | undefined>(() => {
    if (!enabled) return;
    const sources = new Set(sourceUnits.map(unit => unit.messageId));
    function skipReason(message: DemoMessage) {
      // Inside its own review discussion the scope address is just the location
      // of a body. Its other parts still distinguish a ballot from a reason.
      const record = hasReviewContext(message) && sameReviewContext(reviewContext, reviewContextOf(message))
        ? { ...message, parts: message.parts?.filter(part => part.type !== 'relation' || part.relation !== REVIEW_CONTEXT_RELATION) }
        : message;
      if (displayDependencyIds(record) !== null) return 'attached';
      if (sources.has(message.id)) return 'source';
    }
    return {
      canAdd: message => !skipReason(message),
      add(messages) {
        const added: UnitSelection[] = [];
        let attached = 0, source = 0;
        for (const message of messages) {
          const reason = skipReason(message);
          if (reason === 'attached') attached++;
          else if (reason === 'source') source++;
          else added.push({ messageId: message.id, selection: { kind: 'whole' } });
        }
        if (added.length) {
          setDraftUnits(previous => {
            const next = mergeUnits(previous, added);
            return next.length === previous.length ? previous : next;
          });
        }
        const skipped = [attached && translate('{0} 条附属记录', attached), source && translate('{0} 条已在来源集合中的消息', source)].filter(Boolean);
        setNotice(skipped.length ? translate('上次批量选择略过 {0}', skipped.join(translate('、'))) : '');
      },
    };
  }, [enabled, sourceUnits, setDraftUnits, reviewContext]);
  function toggle() {
    setEnabled(previous => !previous);
    setNotice('');
  }
  return { selection, toggle, notice };
}
