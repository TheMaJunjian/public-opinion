import { useLayoutEffect, useRef, useState } from 'react';
import PromptModal from './PromptModal';
import { dialogStyles } from './dialogStyles';

type Props = { open: boolean; onClose: () => void; onRetry: () => void; checking?: boolean; retryMessage?: string };

const permissions = JSON.stringify({ scopes: { tenant: [
  'base:field:read', 'base:field:create', 'base:record:retrieve', 'base:record:create', 'base:record:update',
] } }, null, 2);

function AdminSetup() {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function copyPermissions() {
    try {
      await navigator.clipboard.writeText(permissions);
      setCopyState('copied');
    } catch { setCopyState('manual'); }
  }
  return <details>
    <summary>站点管理员设置</summary>
    <ol style={{ listStyle: 'decimal', paddingInlineStart: '1.4em', display: 'grid', gap: 10, marginTop: 8 }}>
      <li>在飞书创建或选择企业自建应用。在「权限管理 → 批量导入」粘贴公论的权限清单，然后发布应用。
        {' '}<a href="https://open.feishu.cn/app" target="_blank" rel="noopener noreferrer">打开飞书开发者后台</a>
        <div><button type="button" style={dialogStyles.button} onClick={() => void copyPermissions()}>复制权限清单</button>
          {copyState === 'copied' && <small role="status"> 已复制权限清单</small>}</div>
        {copyState === 'manual' && <label>请选中并复制下方清单
          <textarea aria-label="飞书权限清单" rows={5} readOnly value={permissions} onFocus={event => event.currentTarget.select()}
            style={{ ...dialogStyles.input, width: '100%' }} /></label>}
      </li>
      <li>从「凭证与基础信息」取得 App ID 和 App Secret，分别存入服务端的 <code>FEISHU_APP_ID</code> 和 <code>FEISHU_APP_SECRET</code>。
        本地填写项目根目录的 <code>.env</code>，然后重启公论服务。生产部署填写 <code>deploy/.env.prod</code> 或实际部署使用的环境文件，再重新部署 API 服务。</li>
      <li>表主在多维表格右上角选择「添加文档应用」，允许公论应用编辑这份表格。启用高级权限的表格需授予应用可管理权限。</li>
    </ol>
  </details>;
}

export default function FeishuSetupDialog({ open, onClose, onRetry, checking = false, retryMessage }: Props) {
  const intro = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    intro.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [open]);

  return <PromptModal open={open} title="配置飞书会议存储" cancelText="关闭" confirmDisabled={checking}
    confirmText={checking ? '正在检查…' : '配置完成后重试'}
    onCancel={onClose} onConfirm={onRetry}
    message={<div style={{ display: 'grid', gap: 12, whiteSpace: 'normal' }}>
      <p ref={intro} tabIndex={-1}>请站点管理员先接通飞书。接通后，你就可以打开邀请链接，登录公论参加讨论。</p>
      <AdminSetup />
      {retryMessage && <p role="status">{retryMessage}</p>}
    </div>}
  />;
}
