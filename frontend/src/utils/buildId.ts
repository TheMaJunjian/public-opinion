export const currentBuildId = typeof document === 'undefined' ? '' :
  document.querySelector<HTMLMetaElement>('meta[name="gonglun-build"]')?.content ?? '';
