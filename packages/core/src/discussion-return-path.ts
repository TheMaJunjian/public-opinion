/** A router-local destination read back after sign-in with any provider. */
export function discussionReturnPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048 || /[\\#\u0000-\u001f]/.test(value)) return '/';
  const [path] = value.split('?');
  if (path !== '/' && path !== '/discussion' && !/^\/(?:messages|feishu|invitations|users)(?:\/[^/]+)?\/?$/.test(path!)) return '/';
  try {
    if (path!.split('/').some(part => ['.', '..'].includes(decodeURIComponent(part)))) return '/';
  } catch { return '/'; }
  return value;
}
