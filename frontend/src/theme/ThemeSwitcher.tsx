import { useTranslation } from '../i18n/useTranslation';
import { useRef, useState } from 'react';
import PromptModal from '../components/PromptModal';
import { dialogStyles } from '../components/dialogStyles';
import { setTheme, useTheme, THEMES } from './theme';
import ThemeTierPreview from './ThemeTierPreview';
import AboutLink from '../components/AboutLink';

export default function ThemeSwitcher() {
  const t = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return <>
    <button ref={trigger} type="button" className="theme-trigger" title={t('切换界面风格')}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <svg className="theme-trigger-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="10" cy="10" r="8" /><path d="M10 2a8 8 0 0 1 0 16Z" fill="currentColor" />
      </svg>
      <span>{t('风格')}</span>
    </button>
    <PromptModal open={open} title={t('界面风格')} hideActions onConfirm={close} onCancel={close}
      dialogProps={{ className: 'theme-dialog', onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } } }}
      message={<>
        <div role="radiogroup" aria-label={t('界面风格')} className="theme-options">
          {THEMES.map(option => <label key={option.id} data-theme-option={option.id} data-selected={theme === option.id}>
            <input type="radio" name="interface-theme" value={option.id} checked={theme === option.id}
              aria-label={option.name} autoFocus={theme === option.id} onChange={() => setTheme(option.id)} />
            <span className="theme-option-swatch" aria-hidden="true" />
            <span className="theme-option-copy"><span>{option.name}</span><small>{option.description}</small></span>
          </label>)}
        </div>
        <div className="stake-tier-guide">
          <p>{t('投入档位：真假押注＋价值押注，正反双方合计。')}</p>
          <AboutLink href="/about.html#guide-stake-tiers" className="workbench-help-link" onClick={close}>{t('档位说明 ↗')}</AboutLink>
          <ThemeTierPreview theme={theme} />
          <p>{t('原版保留原外观。档位只表示投入规模，不代表正确或胜负；推荐投入另计。')}</p>
        </div>
        <div className="theme-actions"><button type="button" className="theme-close" style={dialogStyles.primaryButton} onClick={close}>{t('关闭')}</button></div>
      </>} />
  </>;
}
