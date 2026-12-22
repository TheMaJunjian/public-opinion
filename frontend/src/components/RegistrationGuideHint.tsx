import { useTranslation } from '../i18n/useTranslation';
import { createPortal } from 'react-dom';
import { useLayoutEffect, useState } from 'react';
import { Z_INDEX } from '../constants/zIndex';
import { dialogStyles } from './dialogStyles';

interface RegistrationGuideHintProps {
  open: boolean;
  onClose: () => void;
}

export default function RegistrationGuideHint({ open, onClose }: RegistrationGuideHintProps) {
  const t = useTranslation();
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const target = document.querySelector<HTMLElement>('[data-guide-button="true"]');
      setTargetRect(target?.getBoundingClientRect() ?? null);
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  if (!open) return null;

  const left = targetRect
    ? Math.max(16, Math.min(targetRect.left, window.innerWidth - 336))
    : 16;
  const top = targetRect ? targetRect.bottom + 14 : 76;

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: Z_INDEX.guide, pointerEvents: 'none' }}>
      {targetRect && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: targetRect.top - 6,
            left: targetRect.left - 8,
            width: targetRect.width + 16,
            height: targetRect.height + 12,
            border: '2px solid var(--line-facc15)',
            borderRadius: 6,
            boxShadow: '0 0 0 9999px var(--shadow-rgba-0-0-0-0-35), 0 0 18px var(--shadow-rgba-250-204-21-0-7)',
          }}
        />
      )}
      <div
        role="dialog"
        aria-label={t('新手提示')}
        data-dialog-panel="true"
        data-dialog-tone="hint"
        style={{
          ...dialogStyles.panel,
          position: 'fixed',
          top,
          left,
          width: 'min(320px, calc(100vw - 32px))',
          boxSizing: 'border-box',
          padding: '16px 18px',
          pointerEvents: 'auto',
        }}
      >
        <div data-dialog-header="true" style={{ ...dialogStyles.header, margin: '-16px -18px 0' }}>{t('欢迎与会者参与公论')}</div>
        <p style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.7 }}>{t('点击上方的“引导”按钮，可以查看分步骤操作引导。')}<br />{t('点击“引导”按钮右侧的“教程”按钮可以查看教程。')}</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
          <button
            type="button"
            onClick={onClose}
            style={dialogStyles.primaryButton}
          >{t('已阅')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
