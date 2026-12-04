export function isFeishuSetupRequired(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  if ('code' in cause && cause.code === 'FEISHU_NOT_CONFIGURED') return true;
  // Older API versions sent the same message without a machine-readable code.
  return !('code' in cause && cause.code) && 'status' in cause && cause.status === 503
    && 'message' in cause && cause.message === '本站尚未配置飞书会议存储。';
}
