import { buildDiscussionTerrain } from './discussionTerrain';
import { isCardMessage, type DemoEdge, type DemoMessage } from './modelBridge';

export function buildBranchReading(messages: DemoMessage[], edges: DemoEdge[], catalog: ReadonlyMap<string, DemoMessage>) {
  const { parent, heights } = buildDiscussionTerrain(messages.filter(isCardMessage), edges, catalog);
  const children = new Map<string, string[]>();
  for (const [id, owner] of parent) {
    const siblings = children.get(owner);
    if (siblings) siblings.push(id);
    else children.set(owner, [id]);
  }
  // Prioritize larger branches in the route picker without changing any card's position.
  for (const siblings of children.values()) siblings.sort((a, b) => heights.get(b)! - heights.get(a)!);
  return { parent, heights, children };
}

export type BranchReading = ReturnType<typeof buildBranchReading>;

export function branchShare(tree: BranchReading, id: string) {
  const count = tree.heights.get(id);
  if (count === undefined) return null;
  const owner = tree.parent.get(id);
  const only = owner !== undefined && tree.children.get(owner)?.length === 1;
  // The parent itself contributes one message outside the sibling denominator.
  const ratio = owner === undefined || only ? null : count / (tree.heights.get(owner)! - 1);
  return { count, only, ratio };
}

export function shareLabel(ratio: number) {
  const percent = ratio * 100;
  if (percent < 1) return '<1%';
  if (percent > 99 && percent < 100) return '>99%';
  return Math.round(percent) + '%';
}
