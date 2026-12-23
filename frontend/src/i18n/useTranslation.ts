import { useState, useSyncExternalStore } from 'react';
import { errorLabel, getLocale, getTranslator, subscribeLocale } from './messages';

export function useLocale() {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/** The translator is stable until the locale changes, including in memoized views. */
export function useTranslation() {
  return useSyncExternalStore(subscribeLocale, getTranslator, getTranslator);
}

/** Keep the error and its code intact for an already-open page. */
export function useErrorNotice() {
  useLocale();
  const [error, setError] = useState<string | Error>('');
  return [errorLabel(error), setError] as const;
}
