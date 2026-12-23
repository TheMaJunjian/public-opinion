import { LOCALE_STORAGE_KEY, locales, resolveLocale, sourceLocale, type Locale } from './locales';

export { LOCALE_STORAGE_KEY, resolveLocale, type Locale } from './locales';

// Chinese is the source language. Keep UI messages separate from authored
// content, persisted command values and the names of imported records.
export type Message = keyof typeof import('./en').default;
export type Catalog = Partial<Record<Message, string>>;
type Value = string | number | null | undefined;
type Translator = (source: Message, ...values: Value[]) => string;

const listeners = new Set<() => void>();
let locale: Locale = sourceLocale;
let catalog: Catalog | undefined;
let generation = 0;
let plurals = new Intl.PluralRules(locale);

export function getLocale() { return locale; }

/** Reuse formatters across cards without capturing the startup locale. */
export function dateFormatter(options: Intl.DateTimeFormatOptions) {
  const cache = new Map<Locale, Intl.DateTimeFormat>();
  return (date: Date | number) => {
    let formatter = cache.get(locale);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, options);
      cache.set(locale, formatter);
    }
    return formatter.format(date);
  };
}
export function subscribeLocale(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Substitute once, so braces, dollar signs and markup in a name stay literal.
// A translation can reorder arguments or choose a singular/plural noun.
function format(message: string, values: Value[]) {
  if (!values.length) return message;
  return message.replace(/\{(\d+)(?:\|([^|{}]*)\|([^{}]*))?\}/g, (_, i, one, other) => {
    const value = values[Number(i)];
    if (one !== undefined) return plurals.select(Number(value)) === 'one' ? one : other;
    return String(value ?? '');
  });
}

/** Format a source-language record independently of the current UI. */
export const sourceText: Translator = (source, ...values) => format(source, values);

/** For non-React formatters. Components subscribe through useTranslation. */
export const translate: Translator = (source, ...values) => format(systemLabel(source), values);

/** Preserve the source key for a system error displayed after a locale change. */
export class UiError extends Error {
  // field is a built-in field name (never a value from the file).
  constructor(readonly source: Message, readonly field?: string, options?: ErrorOptions) {
    super(field === undefined ? translate(source) : translate(source, systemLabel(field)), options);
  }
}

/** Reformat a pending diagnostic at render time, without retrying the request. */
export function errorLabel(error: string | (Error & { readonly displayMessage?: string })) {
  if (typeof error === 'string') return systemLabel(error);
  if (error instanceof UiError) return error.field === undefined ? translate(error.source) : translate(error.source, systemLabel(error.field));
  return error.displayMessage ?? systemLabel(error.message);
}

// A distinct snapshot for React on every language change. A callback kept by a
// long-running operation must also use the language current when it finishes.
let translator = translate;
export const getTranslator = () => translator;

/** Only for system-defined labels, e.g. server enums. Never pass message bodies. */
export function systemLabel(source: string): string {
  return catalog && Object.hasOwn(catalog, source) ? catalog[source as Message] ?? source : source;
}

/** A short UI label may be a command in one place and a noun in another. */
export function contextualLabel(context: 'relation' | 'pagination', source: string) {
  const key = `${context}/${source}` as Message;
  return catalog?.[key] ?? systemLabel(source);
}

/** Cloneable snapshot for worker-generated labels. No user data or DOM state. */
export function localeSnapshot() { return { locale, catalog }; }

export function applyLocaleSnapshot({ locale: next, catalog: messages }: ReturnType<typeof localeSnapshot>) {
  catalog = messages;
  if (locale !== next) {
    locale = next;
    translator = (source, ...values) => translate(source, ...values);
    plurals = new Intl.PluralRules(next);
  }
}

export async function setLocale(next: Locale, persist = true) {
  const request = ++generation;
  let messages: Catalog | undefined;
  if (next !== sourceLocale) {
    // The offline build also caches this chunk. A slow load must not override
    // a more recent selection, including one made in a different tab.
    try {
      // CLI tools also import the formatters, outside Vite. Only the browser
      // locale switch needs the generated lazy imports.
      const loaders = import.meta.glob<{ default: Catalog }>('./*/index.ts');
      const load = loaders[`./${next}/index.ts`];
      if (!load) throw new Error(`Missing UI catalog for ${next}`);
      messages = (await load()).default;
    } catch (error) {
      if (request !== generation) return;
      throw error;
    }
  }
  if (request !== generation) return;
  if (persist) {
    try { localStorage.setItem(LOCALE_STORAGE_KEY, next); } catch { /* This tab can still switch. */ }
  }
  applyLocaleSnapshot({ locale: next, catalog: messages });
  document.documentElement.lang = next;
  document.documentElement.dir = locales[next].direction;
  document.title = locales[next].title;
  const description = translate('公论是讨论、投票和线上文字开会的工具。免登录阅读公开讨论，比较双方理由、人数和投入点数，追溯每条回应和每轮结算。');
  document.querySelector('meta[name="description"]')?.setAttribute('content', description);
  document.querySelector('meta[property="og:locale"]')?.setAttribute('content', locales[next].ogLocale);
  document.querySelector('meta[property="og:title"]')?.setAttribute('content', document.title);
  document.querySelector('meta[property="og:description"]')?.setAttribute('content', translate('让争论有结果，让结论有依据。打开原文，看清双方的人数、投入与理由。'));
  document.querySelector('link[rel="help"]')?.setAttribute('href', locales[next].help);
  for (const listener of listeners) listener();
}

export async function initializeLocale() {
  let saved = null;
  try { saved = localStorage.getItem(LOCALE_STORAGE_KEY); } catch { /* Private browsing. */ }
  const preferred = (value: string | null) => resolveLocale(value, navigator.languages?.length ? navigator.languages : [navigator.language]);
  const apply = (value: string | null) => setLocale(preferred(value), false)
    .catch(() => setLocale(sourceLocale, false));
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOCALE_STORAGE_KEY || event.key === null) void apply(event.newValue);
  };
  window.addEventListener('storage', onStorage);
  // Public guide and demo links can request one language for this visit.
  // Consume the hint before the router starts, without changing other tabs.
  const entry = new URL(window.location.href);
  const requested = entry.searchParams.get('lang');
  if (requested && Object.hasOwn(locales, requested)) {
    entry.searchParams.delete('lang');
    window.history.replaceState(window.history.state, '', entry);
    await apply(requested);
  } else await apply(saved);
  return () => window.removeEventListener('storage', onStorage);
}
