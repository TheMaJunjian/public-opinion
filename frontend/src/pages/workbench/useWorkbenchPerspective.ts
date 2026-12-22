import { translate } from '../../i18n/messages';
import { useEffect, useState } from 'react';
import type { Location, NavigateFunction } from 'react-router-dom';
import type { Participant } from '@gonglun/core';
import { api } from '../../api';
import { readingIdentity, type PerspectivePerson } from '../../utils/readingIdentity';

type Selection = { key: string; person?: PerspectivePerson; error?: string };

/** A viewing preference never changes the auth session, speaker or read-state owner.
 * Online links carry a site id. Archive names stay in this document's memory. */
export function useWorkbenchPerspective(actor: Participant | null, offline: boolean, documentKey: string,
  location: Location, navigate: NavigateFunction) {
  const [local, setLocal] = useState<Selection>();
  const [remote, setRemote] = useState<Selection>();
  const [retry, setRetry] = useState(0);
  const requested = !offline && actor ? new URLSearchParams(location.search).get('perspective') : null;
  const id = requested && requested !== actor?.id ? requested : null;
  const key = JSON.stringify([actor?.id, id, retry]);
  useEffect(() => {
    if (!id) { setRemote(undefined); return; }
    const controller = new AbortController();
    async function resolve(target: string) {
      try {
        if (target.length > 100) throw new Error(translate('无效的与会者标识'));
        const person = await api.getContactIdentity(target, controller.signal);
        if (person.id !== target || !person.username) throw new Error(translate('找不到这位与会者'));
        if (!controller.signal.aborted) setRemote({ key, person });
      } catch (error) {
        if (!controller.signal.aborted) setRemote({ key, error: error instanceof Error ? error.message : translate('无法读取阅览视角') });
      }
    }
    void resolve(id);
    return () => controller.abort();
  }, [id, key]);

  const selected = offline ? local?.key === documentKey ? local : undefined : id && remote?.key === key ? remote : undefined;
  const person = selected?.person;
  const choose = (next?: PerspectivePerson) => {
    if (offline) {
      setLocal(next ? { key: documentKey, person: next } : undefined);
      return;
    }
    const params = new URLSearchParams(location.search);
    if (next && next.id !== actor?.id) params.set('perspective', next.id);
    else params.delete('perspective');
    navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash },
      { state: location.state, replace: true, preventScrollReset: true });
  };
  return {
    actor, offline, person, choose, identity: readingIdentity(person, actor?.username ?? null),
    pending: !!id && !selected, error: selected?.error, retry: () => setRetry(n => n + 1),
  };
}
export type WorkbenchPerspective = ReturnType<typeof useWorkbenchPerspective>;
