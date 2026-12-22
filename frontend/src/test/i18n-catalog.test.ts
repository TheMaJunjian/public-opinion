import { expect, it } from 'vitest';
import { invitationActions } from '@gonglun/core';
import en from '../i18n/en';
import { localeIds, sourceLocale } from '../i18n/locales';
import { CLEAN_FILTER_LABELS, CLEAN_MESSAGE_TYPES, PRESENTATION_SPECS } from '../types';
import { SUB_TYPE_LABELS } from '../pages/workbench/model/relationComposition';

const catalogs = import.meta.glob<{ default: Record<string, string> }>('../i18n/*/index.ts');
const sections = import.meta.glob<Record<string, string>>('../i18n/en/*.json', { eager: true, import: 'default' });
const slots = (s: string) => [...new Set(Array.from(s.matchAll(/\{(\d+)(?:\|[^{}]+)?\}/g), match => match[1]))].sort().join(',');

it('can load every registered language and preserves placeholder indices in each translation', async () => {
  for (const id of localeIds) {
    if (id === sourceLocale) continue;
    const { default: catalog } = await catalogs['../i18n/' + id + '/index.ts']();
    const invalid = Object.entries(catalog).filter(([key, value]) =>
      !Object.hasOwn(en, key) || !value.trim() || slots(key) !== slots(value));
    expect(invalid, id).toEqual([]);
  }
});

it('ships every English section once and covers all registered relation and filter labels', () => {
  const keys = Object.values(sections).flatMap(section => Object.keys(section));
  expect(Object.keys(en).sort()).toEqual(keys.sort());
  expect(Object.entries(en).filter(([, value]) => /\p{Script=Han}/u.test(value))).toEqual([]);
  const labels = [
    ...Object.values(PRESENTATION_SPECS).map(spec => spec.label),
    ...Object.values(invitationActions),
    ...Object.values(CLEAN_FILTER_LABELS),
    ...CLEAN_MESSAGE_TYPES.map(([, label]) => label),
    ...Object.values(SUB_TYPE_LABELS),
  ];
  expect(labels.filter(label => !Object.hasOwn(en, label))).toEqual([]);
});
