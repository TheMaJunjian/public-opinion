import type { Participant } from '@gonglun/core';

/** Legacy files may only provide a signature. A resolved account is matched
 * strictly by id, including where a different record has the same name. */
export type ReadingIdentity = Participant | string | null;
export type PerspectivePerson = Participant & { byName?: boolean; duplicateName?: boolean };
export function readingIdentity(person: PerspectivePerson | undefined, fallback: string | null): ReadingIdentity {
  return !person ? fallback : person.byName ? person.username : person;
}
export function matchesReader(reader: ReadingIdentity, author: string | undefined, authorId?: string) {
  return !!reader && (typeof reader === 'string' ? author === reader : authorId === reader.id);
}

type FileSignature = { author?: string; authorId?: string };
interface FileParticipants {
  users?: readonly Participant[];
  messages?: readonly FileSignature[];
  relations?: readonly FileSignature[];
}

/** An imported file may mix old signatures and account records. Never assign
 * an unaddressed signature to either of two different accounts with that name. */
export function filePerspectives(data: FileParticipants | null): PerspectivePerson[] {
  if (!data) return [];
  const authors = new Map<string, Set<string>>();
  const add = (name?: string, id?: string) => {
    if (!name || id === 'system') return;
    if (!authors.has(name)) authors.set(name, new Set());
    authors.get(name)!.add(id || '');
  };
  for (const user of data.users ?? []) add(user.username, user.id);
  for (const message of data.messages ?? []) add(message.author, message.authorId);
  for (const relation of data.relations ?? []) add(relation.author, relation.authorId);
  const people: PerspectivePerson[] = [];
  for (const [username, ids] of authors) {
    const legacy = ids.delete('');
    if (legacy && ids.size < 2) people.push({ username, id: 'viewer:' + username, byName: true });
    else for (const id of ids) people.push({ username, id, duplicateName: ids.size > 1 });
  }
  return people.sort((a, b) => a.username.localeCompare(b.username, 'zh-CN') || a.id.localeCompare(b.id));
}
