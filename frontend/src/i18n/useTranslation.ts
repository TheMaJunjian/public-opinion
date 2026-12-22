import { useSyncExternalStore } from 'react';
import { getLocale, getTranslator, subscribeLocale } from './messages';

export function useLocale() {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/** The translator is stable until the locale changes, including in memoized views. */
export function useTranslation() {
  return useSyncExternalStore(subscribeLocale, getTranslator, getTranslator);
}
