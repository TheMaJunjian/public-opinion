import { translate } from '../../i18n/messages';
import { useEffect, useMemo, useReducer, useRef, type Dispatch, type SetStateAction } from 'react';
import type { RelationType, UnitSelection } from '../../utils/modelBridge';
import {primaryContributionType,type ContributionDraft,type ContributionDrafts} from './model/contributions';

export interface ComposerState {
  draftUnits: UnitSelection[]; sourceUnits: UnitSelection[]; targetUnits: UnitSelection[];
  activeTextSelectId: string | null; relationType: RelationType | null;
  secondaryRelationType: string; subType: string; subTypeCustomLabel: string;
  relationLabel: string; newMessageContent: string;
  correctionWidth: number;
  stakeAmount: number | ''; relStakeAmount: number | ''; recommendationAmount: number | '';
  contributions:ContributionDrafts;
}
export interface ComposerCheckpoint {
  state: ComposerState;
  textOnTypeSwitch: string; customText: string; textBeforeDelegation: string;
  delegationContent: Record<'create' | 'fulfill', string>;
}
const initialState: ComposerState = {
  draftUnits: [], sourceUnits: [], targetUnits: [], activeTextSelectId: null, relationType: null,
  secondaryRelationType: 'none', subType: '', subTypeCustomLabel: '', relationLabel: '', newMessageContent: '',
  stakeAmount: 1, relStakeAmount: 1, recommendationAmount: 0,
  contributions:{},
  correctionWidth: 320,
};
type Action = { type: 'restore'; state: ComposerState } | { type: 'update'; apply(state: ComposerState): ComposerState };
const reducer = (state: ComposerState, action: Action) => action.type === 'restore' ? action.state : action.apply(state);

/** Owns the draft, selections and mode buffers, including atomic recovery after a rejected send. */
export function useWorkbenchComposer() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const stateRef = useRef(state); stateRef.current = state;
  const transient = useRef<ComposerState | null>(null);
  const subTypeCustomBufferRef = useRef('');
  const savedTextOnTypeSwitchRef = useRef('');
  const savedTextBeforeDelegationRef = useRef('');
  const lastTagSecondaryRef = useRef('recommend');
  const lastDelegationSecondaryRef = useRef<'create' | 'fulfill'>('create');
  const delegationContentBufferRef = useRef<Record<'create' | 'fulfill', string>>({ create: '', fulfill: '' });
  const previousComposerModeRef = useRef('plain::none');
  const setters = useMemo(() => {
    const field = <K extends keyof ComposerState>(key: K): Dispatch<SetStateAction<ComposerState[K]>> => value =>
      { const apply = (current: ComposerState): ComposerState => ({ ...current, [key]: typeof value === 'function'
        ? (value as (previous: ComposerState[K]) => ComposerState[K])(current[key]) : value });
        if (transient.current) transient.current = apply(transient.current);
        else dispatch({ type: 'update', apply }); };
    return {
      setDraftUnits: field('draftUnits'), setSourceUnits: field('sourceUnits'), setTargetUnits: field('targetUnits'),
      setActiveTextSelectId: field('activeTextSelectId'), setRelationType: field('relationType'),
      setSecondaryRelationType: field('secondaryRelationType'), setSubType: field('subType'),
      setSubTypeCustomLabel: field('subTypeCustomLabel'), setRelationLabel: field('relationLabel'),
      setNewMessageContent: field('newMessageContent'), setStakeAmount: field('stakeAmount'),
      setRelStakeAmount: field('relStakeAmount'), setRecommendationAmount: field('recommendationAmount'),
      setCorrectionWidth: field('correctionWidth'),
    };
  }, []);
  const recovery = useMemo(() => ({
    async captureTransient(work: () => Promise<unknown>): Promise<ComposerCheckpoint> {
      const before = { state: stateRef.current, textOnTypeSwitch: savedTextOnTypeSwitchRef.current,
        customText: subTypeCustomBufferRef.current, textBeforeDelegation: savedTextBeforeDelegationRef.current,
        delegationContent: { ...delegationContentBufferRef.current } };
      transient.current = before.state;
      try {
        await work();
        return { state: transient.current!, textOnTypeSwitch: savedTextOnTypeSwitchRef.current,
          customText: subTypeCustomBufferRef.current, textBeforeDelegation: savedTextBeforeDelegationRef.current,
          delegationContent: { ...delegationContentBufferRef.current } };
      } finally {
        transient.current = null;
        savedTextOnTypeSwitchRef.current = before.textOnTypeSwitch;
        subTypeCustomBufferRef.current = before.customText;
        savedTextBeforeDelegationRef.current = before.textBeforeDelegation;
        delegationContentBufferRef.current = before.delegationContent;
      }
    },
    capture(): ComposerCheckpoint {
      return { state: stateRef.current, textOnTypeSwitch: savedTextOnTypeSwitchRef.current,
        customText: subTypeCustomBufferRef.current, textBeforeDelegation: savedTextBeforeDelegationRef.current,
        delegationContent: { ...delegationContentBufferRef.current } };
    },
    restore(checkpoint: ComposerCheckpoint) {
      savedTextOnTypeSwitchRef.current = checkpoint.textOnTypeSwitch;
      subTypeCustomBufferRef.current = checkpoint.customText;
      savedTextBeforeDelegationRef.current = checkpoint.textBeforeDelegation;
      delegationContentBufferRef.current = { ...checkpoint.delegationContent };
      previousComposerModeRef.current = `${checkpoint.state.relationType ?? 'plain'}::${checkpoint.state.secondaryRelationType}`;
      dispatch({ type: 'restore', state: checkpoint.state });
    },
  }), []);
  const setContribution=useMemo(()=>(type:string,field:keyof ContributionDraft,value:number|'')=>{
    dispatch({type:'update',apply:current=>{
      const primary=primaryContributionType(current.relationType,current.secondaryRelationType);
      const old=current.contributions?.[type]??{truth:type==='TEXT'?current.stakeAmount:type===primary?current.relStakeAmount:1,value:type===primary?current.recommendationAmount:0};
      return {...current,contributions:{...current.contributions,[type]:{...old,[field]:value}},
        ...(field==='truth'&&type==='TEXT'?{stakeAmount:value}:{}),
        ...(field==='truth'&&type===primary&&type!=='TEXT'?{relStakeAmount:value}:{}),
        ...(field==='value'&&type===primary?{recommendationAmount:value}:{})};
    }});
  },[]);
  const { relationType, secondaryRelationType } = state;
  useEffect(() => {
    const mode = `${relationType ?? 'plain'}::${secondaryRelationType}`;
    const previousMode = previousComposerModeRef.current;
    if (mode === previousMode) return;
    if (mode === 'tag::attention' || mode === 'tag::block') setters.setSubType('YES');
    else if (previousMode === 'tag::attention' || previousMode === 'tag::block') setters.setSubType('');
    const content = stateRef.current.newMessageContent;
    const wasDelegation = previousMode.startsWith('delegation::');
    if (relationType === 'proposal') {
      if (secondaryRelationType === '终止结算' || secondaryRelationType === '分配收入') setters.setNewMessageContent('');
      else if (secondaryRelationType === '充值分账') setters.setNewMessageContent(translate('充值总额=1000\n收入池分成=100\n指定与会者=user-id'));
      else if (secondaryRelationType === '运营收入注入') setters.setNewMessageContent(translate('收入金额=1000\n来源=服务收入'));
    }
    if (relationType === 'delegation' && !wasDelegation) savedTextBeforeDelegationRef.current = content;
    if (wasDelegation) {
      const previousKind = previousMode.slice('delegation::'.length);
      if (previousKind === 'create' || previousKind === 'fulfill') delegationContentBufferRef.current[previousKind] = content;
    }
    if (relationType === 'delegation') {
      if (secondaryRelationType === 'create' || secondaryRelationType === 'fulfill') {
        lastDelegationSecondaryRef.current = secondaryRelationType;
        setters.setNewMessageContent(delegationContentBufferRef.current[secondaryRelationType]
          || (secondaryRelationType === 'create' ? translate('报酬数量=100\n委托内容=') : translate('完成说明=')));
      } else setters.setSecondaryRelationType(lastDelegationSecondaryRef.current);
    } else if (wasDelegation) setters.setNewMessageContent(savedTextBeforeDelegationRef.current);
    previousComposerModeRef.current = mode;
  }, [relationType, secondaryRelationType, setters]);
  return { ...state, ...setters, ...recovery,setContribution, subTypeCustomBufferRef, savedTextOnTypeSwitchRef,
    savedTextBeforeDelegationRef, lastTagSecondaryRef, lastDelegationSecondaryRef, delegationContentBufferRef };
}
export type WorkbenchComposer = ReturnType<typeof useWorkbenchComposer>;
