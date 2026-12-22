import { translate } from '../i18n/messages';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { advanceUsageClock, gitUsagePointMs, gitUsageReportMs, nextUsageRefresh, usageDay, type RepositoryClock } from '@gonglun/core';
import { GitClockAccessError, type ClockStatus, type GitPointsView } from '../utils/gitRepositoryPoints';
import { GitHubRequestError } from '../utils/gitMeetingTransport';

export function useGitUsageClock(view: GitPointsView | undefined, onBalance?:()=>void) {
  const latest = useRef(view);
  const notify=useRef(onBalance);
  useLayoutEffect(()=>{notify.current=onBalance;},[onBalance]);
  useLayoutEffect(() => { latest.current = view; }, [view]);
  const [status, setStatus] = useState<ClockStatus>();
  const client = view?.client, actor = view?.user?.id, policy = view?.policy;
  const journal = policy?.journalId;
  useEffect(() => {
    setStatus(undefined);
    const policy = latest.current?.policy;
    if (!client || !actor || !policy) return;
    const stop = new AbortController();
    if(policy.service){
      const live=client.live;
      if(!live||!latest.current?.member)return;
      let active:string|undefined, timer:number|undefined, closed=false;
      let queue=Promise.resolve();
      function report(id:string,action:'start'|'tick'|'stop'){
        queue=queue.then(async()=>{
          if(action!=='stop' && (closed||active!==id))return;
          try{
            const clock=await live!.report(id,action,action==='stop'?AbortSignal.timeout(8000):stop.signal);
            if(!closed && active===id){
              setStatus({client:client!,message:translate('正在累计前台使用时长'),duration:clock.duration});
              if(action==='tick')notify.current?.();
            }
          }catch(error){if(!closed&&active===id)setStatus({client:client!,message:error instanceof Error?error.message:translate('计时暂未同步'),failed:true});}
        });
      }
      function leave(){
        window.clearTimeout(timer);
        if(active){const id=active;active=undefined;report(id,'stop');}
      }
      function visible(){
        if(document.hidden || closed){leave();return;}
        if(active)return;
        const id=crypto.randomUUID();active=id;report(id,'start');
        const tick=()=>{if(active!==id || document.hidden)return;report(id,'tick');
          timer=window.setTimeout(tick,gitUsageReportMs+Math.random()*10_000);};
        timer=window.setTimeout(tick,gitUsagePointMs+150+Math.random()*1500);
      }
      document.addEventListener('visibilitychange',visible);
      window.addEventListener('pagehide',leave);window.addEventListener('pageshow',visible);
      visible();
      return ()=>{closed=true;leave();stop.abort();document.removeEventListener('visibilitychange',visible);
        window.removeEventListener('pagehide',leave);window.removeEventListener('pageshow',visible);};
    }
    let clock: RepositoryClock | undefined, timer: number, busy = false, denied = false, retry = 5000, retryAt = 0;
    const schedule = (ms: number) => { window.clearTimeout(timer); timer = window.setTimeout(tick, Math.max(100, ms)); };
    async function tick() {
      if (stop.signal.aborted || busy || denied) return;
      if (retryAt > Date.now()) { schedule(retryAt - Date.now()); return; }
      busy = true;
      try {
        const stored = latest.current?.balance?.usage;
        if (stored && (!clock || stored.through >= clock.through || client!.hasSeenBeat(clock.comment))) clock = stored;
        const now = client!.now();
        if (!clock || clock.readyAt === null || clock.day !== usageDay(now) || now >= clock.readyAt) {
          const round = clock && clock.readyAt !== null && clock.day === usageDay(now) ? clock.comment : null;
          const result = await client!.clockBeat(policy!, actor!, round, stop.signal);
          stop.signal.throwIfAborted();
          const day = usageDay(result.at);
          const opening = !clock || clock.day !== day || clock.readyAt === null;
          const previous = opening ? {day, earned: 0, readyAt: null} : clock!;
          const step = advanceUsageClock(previous, result.at, opening ? 'start' : 'tick');
          if (opening || step.award) clock = {...step.clock, issue: policy!.journal, comment: result.comment, started: opening ? result.at : clock!.started, through: result.at};
        }
        if (!clock) throw new Error(translate('等待 GitHub 确认本轮计时。'));
        retry = 5000;
        setStatus({client: client!, message: translate('正在按使用时长积累贡献点'), earned:clock.earned, day:clock.day, waitSeconds:clock.earned + 1});
        schedule(Math.min(clock.readyAt!, nextUsageRefresh(clock.started)) - client!.now() + 100);
      } catch (error) {
        if (stop.signal.aborted) return;
        setStatus({client: client!, message: error instanceof Error ? error.message : translate('计时同步失败'), failed: true});
        denied = error instanceof GitClockAccessError || error instanceof GitHubRequestError &&
          (error.status === 401 || error.status === 403 && !error.retryAt);
        if (!denied) {
          retry = Math.min(300_000, retry * 2);
          retryAt = Math.max(Date.now() + retry, error instanceof GitHubRequestError ? error.retryAt ?? 0 : 0);
          schedule(retryAt - Date.now());
        }
      } finally { busy = false; }
    }
    void tick();
    window.addEventListener('online', tick);
    return () => { stop.abort(); window.clearTimeout(timer); window.removeEventListener('online', tick); };
  }, [client, actor, journal, view?.member, policy?.version]);
  return status?.client === client ? status : undefined;
}
