/** Public UI languages. Each non-source locale has a lazy ./<id>/index.ts
 * catalog. Keep the native names here so switching needs no other catalog. */
export const locales = {
  'zh-CN': {
    title: '公论 — 价值证明共识系统', name: '中文', switchLabel: '切换为简体中文', ogLocale: 'zh_CN',
    help: '/about.html', demo: '/demo.html', direction: 'ltr',
    recap: ['【已有共识】', '【仍有分歧】', '【下一步】'],
    loading: '正在加载', starting: '正在启动公论，请稍候…',
  },
  en: {
    title: 'Gonglun — Proof of Value Consensus', name: 'English', switchLabel: 'Switch to English', ogLocale: 'en_US',
    help: '/about-en.html', demo: '/demo-en.html', direction: 'ltr',
    recap: ['[Agreements]', '[Open questions]', '[Next steps]'],
    loading: 'Loading', starting: 'Starting Gonglun…',
  },
} as const;

export type Locale = keyof typeof locales;
export const sourceLocale: Locale = 'zh-CN';
export const localeIds = Object.keys(locales) as Locale[];
export const LOCALE_STORAGE_KEY = 'gonglun.locale';

export function resolveLocale(saved: string | null, languages: readonly string[]): Locale {
  if (saved && Object.hasOwn(locales, saved)) return saved as Locale;
  for (const language of languages) {
    const tag = language.toLowerCase();
    const match = localeIds.find(id => id.toLowerCase() === tag)
      ?? localeIds.find(id => id.toLowerCase().split('-')[0] === tag.split('-')[0]);
    if (match) return match;
  }
  return sourceLocale;
}
