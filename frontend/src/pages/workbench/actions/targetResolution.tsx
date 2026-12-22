import { translate } from '../../../i18n/messages';
import React from "react";
import type { Relation, TargetRef } from "../../../types";
import { getPresentationSpec } from "../../../types";
import { isWholeMessageSelection } from '../../../utils/messageElementSelection';
import type {
  DemoEdge,
  DemoMessage,
  RelationType,
  UnitSelection
} from "../../../utils/modelBridge";
import { isContentKind, unitSelectionToTargetRef } from "../../../utils/modelBridge";
import { createContainerOwnership, getContainerAncestorChain } from '../model/ownership';
import type { ContainerEffect } from '../model/containerEffect';
import { mergeUnits,relationTargetUnits } from '../model/selection';
import { displayDependencyIds, edgeDisplayDependencyIds } from '../../../utils/displayDependency';
import { reviewContextOf, sameReviewContext, type ReviewContext } from '@gonglun/core';

interface ContainerTargetDependencies {
  containerEffect?: Pick<ContainerEffect, 'ownership' | 'rejectedContainerIds' | 'joinByTarget'>;
}

function wholeMessageUnits(units: UnitSelection[]): UnitSelection[] {
  return mergeUnits([], units.filter(unit => isWholeMessageSelection(unit, unit.messageId)));
}

interface CollectExclusiveRelationMsgIdsDependencies {
  edges: DemoEdge[];
  msgMap: Map<string, DemoMessage>;
}

export function collectExclusiveRelationMsgIds(context: CollectExclusiveRelationMsgIdsDependencies, hiddenTextIds: Set<string>, ownedRelationIds: Set<string>): Set<string> {
  const { edges, msgMap } = context;
  const ids = new Set<string>();
  const edgesByRel = new Map<string, DemoEdge[]>();
  const attachedByHost = new Map<string, string[]>();
  for (const e of edges) {
    const arr = edgesByRel.get(e.relationMessageId) ?? [];
    arr.push(e);
    edgesByRel.set(e.relationMessageId, arr);
  }
  for (const [relMsgId, relEdges] of edgesByRel) {
    const relType = String(relEdges[0]?.relationType ?? '').toLowerCase();
    if (getPresentationSpec(relType).isContainer || relType === 'join') continue;
    if (ownedRelationIds.has(relMsgId)) continue;
    const hosts = edgeDisplayDependencyIds(msgMap.get(relMsgId), relEdges);
    if (hosts !== null) {
      for (const host of hosts) {
        const attached = attachedByHost.get(host) ?? [];
        attached.push(relMsgId); attachedByHost.set(host, attached);
      }
      if (hosts.some(id => hiddenTextIds.has(id) || ownedRelationIds.has(id) || ids.has(id))) ids.add(relMsgId);
      continue;
    }
    const textEndpoints = relEdges
      .flatMap(e => [e.from.messageId, e.to.messageId])
      .filter(mid => { const m = msgMap.get(mid); return m && isContentKind(m.kind); });
    if (textEndpoints.length > 0) {
      if (textEndpoints.some(mid => hiddenTextIds.has(mid))) ids.add(relMsgId);
      continue;
    }
    // No text endpoints — all targets are relation messages.
    // Hide if any target relation is owned by a CLASSIFY/SUMMARY.
    const relEndpoints = relEdges
      .flatMap(e => [e.from.messageId, e.to.messageId])
      .filter(mid => msgMap.get(mid)?.kind === 'relation');
    if (relEndpoints.some(mid => ownedRelationIds.has(mid))) {
      ids.add(relMsgId);
    }
  }
  const queue = [...hiddenTextIds, ...ownedRelationIds, ...ids];
  for (let index = 0; index < queue.length; index++) {
    for (const attached of attachedByHost.get(queue[index]) ?? []) {
      if (ids.has(attached)) continue;
      ids.add(attached); queue.push(attached);
    }
  }
  return ids;
}

interface GetGroupedTargetTextMessageIdsDependencies extends ContainerTargetDependencies {
  msgMap: Map<string, DemoMessage>;
  relationTypeByRelMsgId: Map<string, RelationType>;
  relationById: Map<string, Relation>;
}

export function getGroupedTargetTextMessageIds(context: GetGroupedTargetTextMessageIdsDependencies, units: UnitSelection[]): string[] {
  const { msgMap, relationTypeByRelMsgId, relationById } = context;
  const ownership = context.containerEffect?.ownership ?? createContainerOwnership([...relationById.values()]);
  const ids = new Set<string>();
  for (const unit of wholeMessageUnits(units)) {
    if (msgMap.get(unit.messageId)?.kind && isContentKind(msgMap.get(unit.messageId)!.kind)) {
      ids.add(unit.messageId);
      continue;
    }
    const relType = relationTypeByRelMsgId.get(unit.messageId);
    if (relType !== "classify" && relType !== "merge" && relType !== "arrange" && relType !== "summary") continue;
    const owned = ownership.owned(unit.messageId);
    owned.textIds.forEach(id => ids.add(id));
  }
  return [...ids];
}

interface PromoteCompleteContainerSelectionsDependencies extends ContainerTargetDependencies {
  relations: Relation[];
}

export function promoteCompleteContainerSelections(context: PromoteCompleteContainerSelectionsDependencies, units: UnitSelection[]): UnitSelection[] {
  const { relations } = context;
  let selected = mergeUnits([], units);
  const containerRelations = relations.filter(relation =>
    ['ARRANGE', 'MERGE', 'SUMMARY'].includes(relation.relationType?.toUpperCase() ?? '')
    && !context.containerEffect?.rejectedContainerIds.has(relation.id)
  );
  const ownership = context.containerEffect?.ownership ?? createContainerOwnership(relations);

  const selectedContainerIds = new Set(
    selected
      .filter(unit => isWholeMessageSelection(unit, unit.messageId) && unit.reference?.revision === undefined && containerRelations.some(container => container.id === unit.messageId))
      .map(unit => unit.messageId)
  );
  if (selectedContainerIds.size > 0) {
    const nestedSelectedIds = new Set<string>();
    for (const containerId of selectedContainerIds) {
      const owned = ownership.owned(containerId);
      owned.textIds.forEach(id => nestedSelectedIds.add(id));
      owned.relationIds.forEach(id => nestedSelectedIds.add(id));
    }
    selected = selected.filter(unit =>
      !isWholeMessageSelection(unit, unit.messageId) || unit.reference?.revision !== undefined || !nestedSelectedIds.has(unit.messageId) || selectedContainerIds.has(unit.messageId)
    );
  }

  // Repeatedly promote inner containers first, then their complete parents.
  let changed = true;
  while (changed) {
    changed = false;
    const selectedIds = new Set(wholeMessageUnits(selected).filter(unit => unit.reference?.revision === undefined).map(unit => unit.messageId));
    for (const container of containerRelations) {
      if (selectedIds.has(container.id)) continue;
      const owned = ownership.owned(container.id);
      if (owned.textIds.size === 0 || ![...owned.textIds].every(id => selectedIds.has(id))) continue;
      selected = [
        ...selected.filter(unit => !isWholeMessageSelection(unit, unit.messageId) || unit.reference?.revision !== undefined || !owned.textIds.has(unit.messageId)),
        { messageId: container.id, selection: { kind: 'whole' } },
      ];
      changed = true;
      break;
    }
  }
  return selected;
}

interface ResolveEffectiveTargetUnitsDependencies {
  msgMap: Map<string, DemoMessage>;
  promoteCompleteContainerSelections: (units: UnitSelection[]) => UnitSelection[];
}

export function resolveEffectiveTargetUnits(context: ResolveEffectiveTargetUnitsDependencies, draft: UnitSelection[], targets: UnitSelection[], currentRelationType: string | null): UnitSelection[] {
  const { msgMap, promoteCompleteContainerSelections } = context;
  const selected = draft.length > 0 ? draft : targets;
  // Correction validation must see every selection, including a whole message
  // selected alongside one of its fields or fragments.
  if (currentRelationType === 'correct') return selected;
  const rawTargets = currentRelationType&&!['classify','summary','merge','arrange'].includes(currentRelationType)
    ?relationTargetUnits(selected,msgMap):selected;
  if (rawTargets.some(unit => unit.reference || msgMap.get(unit.messageId)?.parts)) return rawTargets;
  return ['classify', 'summary', 'merge', 'arrange'].includes(currentRelationType ?? '')
    ? promoteCompleteContainerSelections(rawTargets) : rawTargets;
}

interface GetClassifyTargetRefsDependencies {
  msgMap: Map<string, DemoMessage>;
  organizationTargetRef: (unit: UnitSelection) => TargetRef;
  relationTypeByRelMsgId: Map<string, RelationType>;
}

export function getClassifyTargetRefs(context: GetClassifyTargetRefsDependencies, units: UnitSelection[]): TargetRef[] {
  const { msgMap, organizationTargetRef, relationTypeByRelMsgId } = context;
  if (units.some(unit => unit.reference || msgMap.get(unit.messageId)?.parts)) {
    return mergeUnits([], units).map(unit => organizationTargetRef(unit));
  }
  const res: TargetRef[] = [];
  const seen = new Set<string>();
  for (const u of wholeMessageUnits(units)) {
    const mid = u.messageId;
    const m = msgMap.get(mid);
    if (!m) continue;
    if (m.kind && isContentKind(m.kind)) {
      const key = `message:${mid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      res.push({ kind: "message", messageId: mid });
      continue;
    }
    const relType = relationTypeByRelMsgId.get(mid);
    if (relType !== "classify" && relType !== "merge" && relType !== "arrange" && relType !== "summary") {
      // Non-container relation types (proposal, code_change, operations etc.)
      // are treated as relation-kind targets — they become opaque cards when classified.
      if (relType !== undefined) {
        const key = "relation:" + mid;
        if (!seen.has(key)) {
          seen.add(key);
          res.push({ kind: "relation", relationId: mid });
        }
      }
      continue;
    }
    // All container types (classify/summary/arrange/merge): add as a single
    // relation-kind target.  The container itself joins the parent — its
    // children do NOT get individual join relations to the parent.
    const key = `relation:${mid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    res.push({ kind: "relation", relationId: mid });
  }
  return res;
}

interface OrganizationTargetRefDependencies {
  msgMap: Map<string, DemoMessage>;
}

export function organizationTargetRef(context: OrganizationTargetRefDependencies, unit: UnitSelection): TargetRef {
  const { msgMap } = context;
  const ref = unitSelectionToTargetRef(unit, msgMap);
  return !unit.reference && isWholeMessageSelection(unit, unit.messageId)
    ? { ...ref, reference: { messageId: unit.messageId } } : ref;
}

interface GetContainerMembershipTargetErrorDependencies extends ContainerTargetDependencies {
  relations: Relation[];
  reviewContext?: ReviewContext;
}

export function getContainerMembershipTargetError(context: GetContainerMembershipTargetErrorDependencies, units: UnitSelection[]): string | null {
  const { relations } = context;
  if (units.some(unit => !isWholeMessageSelection(unit, unit.messageId) || unit.reference?.revision !== undefined)) {
    return translate('组织成员需选择当前完整消息；已选元素、文本片段和历史版本可用于引用或讨论。');
  }
  const attached = getDependentDisplayTargets({ relationById: new Map(relations.map(relation => [relation.id, relation])),reviewContext:context.reviewContext }, units)[0];
  if (attached) return translate('消息 {0} 跟随依赖消息显示，不能作为容器的独立成员。', attached.messageId);
  const selectedIds = new Set(wholeMessageUnits(units).map(unit => unit.messageId));
  const blockedContainerIds = new Set(
    relations
      .filter(relation => ['ARRANGE', 'MERGE', 'SUMMARY'].includes(relation.relationType?.toUpperCase() ?? ''))
      .filter(relation => !context.containerEffect?.rejectedContainerIds.has(relation.id))
      .map(relation => relation.id)
  );
  const isSelectedMember = (ref: TargetRef, joinId: string): boolean => {
    const targetId = ref.kind === 'relation' ? ref.relationId : ref.messageId;
    return selectedIds.has(targetId)
      && (!context.containerEffect || context.containerEffect.joinByTarget.get(targetId) === joinId);
  };
  const memberships = relations.filter(relation => {
    if (relation.relationType?.toUpperCase() !== 'JOIN'
      || !relation.sourceMessageId
      || !blockedContainerIds.has(relation.sourceMessageId)) return false;
    return relation.targetRefs.some(ref => isSelectedMember(ref, relation.id));
  });
  const errors = memberships.flatMap(membership => {
    if (!membership.sourceMessageId) return [];
    const containerType = relations.find(relation => relation.id === membership.sourceMessageId)?.relationType?.toUpperCase();
    const containerTypeLabel = containerType === 'ARRANGE' ? translate('排列')
      : containerType === 'MERGE' ? translate('归并')
        : containerType === 'SUMMARY' ? translate('总结')
          : containerType ?? translate('未知');
    return membership.targetRefs
      .filter(ref => isSelectedMember(ref, membership.id))
      .map(ref => {
        const targetId = ref.kind === 'relation' ? ref.relationId : ref.messageId;
        return translate('消息({0})已加入{1}关系消息({2})，不能作为独立目标。', targetId, containerTypeLabel, membership.sourceMessageId);
      });
  });
  return errors.length > 0
    ? translate('以下消息不能作为具体容器的独立目标：\n{0}', [...new Set(errors)].join('\n'))
    : null;
}

interface GetContainerCycleErrorDependencies {
  currentClassifyRelMsgId: string | null;
  latestClassifyRelMsgIdRef: React.MutableRefObject<string | null>;
  relationById: Map<string, Relation>;
  relations: Relation[];
}

export function getContainerCycleError(context: GetContainerCycleErrorDependencies, units: UnitSelection[]): string | null {
  const { currentClassifyRelMsgId, latestClassifyRelMsgIdRef, relationById, relations } = context;
  const currentContainerId = currentClassifyRelMsgId ?? latestClassifyRelMsgIdRef.current;
  if (!currentContainerId) return null;
  const current = relationById.get(currentContainerId);
  if (!current || !['CLASSIFY', 'MERGE', 'ARRANGE', 'SUMMARY'].includes(current.relationType.toUpperCase())) return null;
  const forbiddenIds = new Set([
    currentContainerId,
    ...getContainerAncestorChain(currentContainerId, relations),
  ]);
  const target = wholeMessageUnits(units).find(unit => forbiddenIds.has(unit.messageId));
  if (!target) return null;
  const targetType = relationById.get(target.messageId)?.relationType?.toUpperCase();
  const targetLabel = targetType === 'ARRANGE' ? translate('排列')
    : targetType === 'MERGE' ? translate('归并')
      : targetType === 'SUMMARY' ? translate('总结')
        : targetType === 'CLASSIFY' ? translate('分类')
          : translate('容器');
  return translate('不能将{0}消息({1})作为目标，否则会形成容器循环。', targetLabel, target.messageId);
}

interface GetJoinContainerCycleErrorDependencies {
  relationById: Map<string, Relation>;
  relations: Relation[];
}

export function getJoinContainerCycleError(context: GetJoinContainerCycleErrorDependencies, sourceContainerId: string, targetIds: string[]): string | null {
  const { relationById, relations } = context;
  const source = relationById.get(sourceContainerId);
  if (!source || !['CLASSIFY', 'MERGE', 'ARRANGE', 'SUMMARY'].includes(source.relationType.toUpperCase())) return null;
  for (const targetId of targetIds) {
    const target = relationById.get(targetId);
    if (!target || !['CLASSIFY', 'MERGE', 'ARRANGE', 'SUMMARY'].includes(target.relationType.toUpperCase())) continue;
    if (sourceContainerId !== targetId && !getContainerAncestorChain(sourceContainerId, relations).includes(targetId)) continue;
    const targetLabel = target.relationType.toUpperCase() === 'ARRANGE' ? translate('排列')
      : target.relationType.toUpperCase() === 'MERGE' ? translate('归并')
        : target.relationType.toUpperCase() === 'SUMMARY' ? translate('总结')
          : translate('分类');
    const sourceLabel = source.relationType.toUpperCase() === 'ARRANGE' ? translate('排列')
      : source.relationType.toUpperCase() === 'MERGE' ? translate('归并')
        : source.relationType.toUpperCase() === 'SUMMARY' ? translate('总结')
          : translate('分类');
    return translate('已有{0}消息({1})不能加入{2}消息({3})，因为两者已存在包含关系，会形成容器循环。', targetLabel, targetId, sourceLabel, sourceContainerId);
  }
  return null;
}

interface GetDependentDisplayTargetsDependencies {
  relationById: Map<string, Relation>;
  reviewContext?: ReviewContext;
}

export function getDependentDisplayTargets(input: GetDependentDisplayTargetsDependencies, units: UnitSelection[]): { messageId: string; dependencyId: string; }[] {
  const { relationById } = input;
  const dependencies: Array<{ messageId: string; dependencyId: string }> = [];
  for (const unit of wholeMessageUnits(units)) {
    const relation = relationById.get(unit.messageId);
    if (!relation) continue;
    if(sameReviewContext(input.reviewContext,reviewContextOf(relation)))continue;
    const ids = displayDependencyIds(relation);
    if (ids !== null) dependencies.push({ messageId: unit.messageId, dependencyId: ids[0] ?? unit.messageId });
  }
  return dependencies;
}

interface GetDependentDisplayTargetDependencies {
  getDependentDisplayTargets: (units: UnitSelection[]) => Array<{ messageId: string; dependencyId: string; }>;
}

export function getDependentDisplayTarget(context: GetDependentDisplayTargetDependencies, messageId: string): { messageId: string; dependencyId: string; } | null {
  const { getDependentDisplayTargets } = context;
  return getDependentDisplayTargets([{ messageId, selection: { kind: 'whole' } }])[0] ?? null;
}

interface HasCrossNonReferenceTextLinkForClassifyTargetsDependencies extends ContainerTargetDependencies {
  effectiveTargetUnits: UnitSelection[];
  msgMap: Map<string, DemoMessage>;
  relationTypeByRelMsgId: Map<string, RelationType>;
  relationById: Map<string, Relation>;
  relations: Relation[];
  edges: DemoEdge[];
}

export function hasCrossNonReferenceTextLinkForClassifyTargets(context: HasCrossNonReferenceTextLinkForClassifyTargetsDependencies, _targetTextIds: string[], selectionUnits: UnitSelection[] = context.effectiveTargetUnits): string | null {
  // Semantic links may cross organization boundaries. Only existing protected
  // containers constrain membership; whole-container selections stay opaque.
  const ownership = context.containerEffect?.ownership ?? createContainerOwnership(context.relations);
  const selected = new Set(selectionUnits.filter(unit=>isWholeMessageSelection(unit,unit.messageId)).map(unit=>unit.messageId));
  for (const container of context.relations) {
    const type=container.relationType.toUpperCase();
    if(!['MERGE','ARRANGE','SUMMARY'].includes(type)||selected.has(container.id)||context.containerEffect?.rejectedContainerIds.has(container.id))continue;
    const owned=ownership.owned(container.id);
    const member=[...selected].find(id=>owned.textIds.has(id)||owned.relationIds.has(id));
    if(member){
      const label=type==='MERGE'?translate('归并'):type==='SUMMARY'?translate('总结'):translate('排列');
      return translate('消息({0})已在{1}消息({2})中，不能拆分已有容器，请选择整个容器。', member, label, container.id);
    }
  }
  return null;
}

interface GetSelectedWholeMessageIdsDependencies {
  draftUnits: UnitSelection[];
}

export function getSelectedWholeMessageIds(context: GetSelectedWholeMessageIdsDependencies): string[] {
  const { draftUnits } = context;
  const ids = draftUnits.filter(u => isWholeMessageSelection(u, u.messageId)).map(u => u.messageId);
  return Array.from(new Set(ids));
}
