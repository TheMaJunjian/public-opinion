import { getPresentationSpec } from '../types';
import { contextualLabel } from './messages';

/** Display only. Keep canonical relation names and authored labels in the model. */
export function relationDisplayName(type: string): string {
  const label = getPresentationSpec(type).label;
  return label === type ? type : contextualLabel('relation', label);
}
