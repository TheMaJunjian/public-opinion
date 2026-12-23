import { setLocale } from '../i18n/messages';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SpeakerTitlePicker, SpeakerTitle } from '../components/SpeakerTitle';
import { SpeakerSignatureMode, useSpeakerTitle } from '../hooks/useSpeakerTitle';
import { clearCloudMeetingStorage } from '../utils/cloudMeetingAccount';
import type { DemoMessage } from '../utils/modelBridge';

const message: DemoMessage = {
  id: 'first', kind: 'normal', author: '甲', createdAt: '', content: '原文',
  parts: [{ type: 'data', id: 'local-origin', value: { format: 'gonglun-local-message', version: 1, speakerTitle: '公爵' } }],
};

function View({ speaker, room = 'A', cloud = false }: { speaker?: string; room?: string; cloud?: boolean }) {
  const settings = useSpeakerTitle(true, room, speaker, cloud);
  return <>
    <SpeakerTitlePicker speaker={speaker} {...settings}/>
    <SpeakerSignatureMode.Provider value={settings.hidden ? 'name' : 'full'}>
      <article><SpeakerTitle withName message={message}/></article>
    </SpeakerSignatureMode.Provider>
  </>;
}

const picker = () => screen.getByRole('button', { name: /发言爵位/ });
function open() {
  fireEvent.click(picker());
  return within(screen.getByRole('dialog', { name: '发言爵位' }));
}
const submit = () => fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
afterEach(async () => { cleanup(); localStorage.clear(); await setLocale('zh-CN', false); });

it('previews the five crests, validates a custom title, and only saves an explicit choice', () => {
  render(<View speaker="甲" />);
  const dialog = open();
  for (const [name, emblem] of [['男爵','青竹'],['子爵','流云'],['伯爵','金桂'],['侯爵','星图'],['公爵','日冕']]) {
    const option = dialog.getByRole('button', { name: new RegExp(name) });
    expect(option).toHaveTextContent(emblem);
    fireEvent.click(option);
    expect(option).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.keyDown(dialog.getByLabelText('自定义称号'), {key: 'Escape'});
  expect(picker()).toHaveTextContent('不佩戴');
  expect(picker()).toHaveFocus();
  const input = open().getByLabelText('自定义称号');
  fireEvent.change(input, { target: { value: '一二三四五六七八九' } });
  expect(screen.getByRole('button', { name: '保存设置' })).toBeDisabled();
  fireEvent.change(input, { target: { value: ' 松风·行者 ' } });
  submit();
  expect(picker()).toHaveTextContent('松风·行者');
  expect(screen.getByRole('article')).toHaveTextContent('甲公爵');
  fireEvent.click(open().getByRole('button', { name: /不佩戴/ }));
  submit();
  expect(picker()).toHaveTextContent('不佩戴');
});

it('lets the input method cancel composition before Escape dismisses the picker', () => {
  render(<View speaker="甲" />);
  const input = open().getByLabelText('自定义称号');
  fireEvent.change(input, { target: { value: '松风' } });
  expect(fireEvent.keyDown(input, { key: 'Escape', isComposing: true })).toBe(true);
  expect(input).toHaveValue('松风');
  expect(screen.getByRole('dialog', { name: '发言爵位' })).toBeVisible();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: '发言爵位' })).toBeNull();
  expect(picker()).toHaveTextContent('不佩戴');
});

it('scopes the next signature to the speaker and room, hides locally even in read-only mode and clears cloud choices on logout', () => {
  const view = render(<View speaker="甲" cloud />);
  fireEvent.click(open().getByRole('button', { name: /子爵/ }));
  submit();
  view.rerender(<View speaker="乙" cloud />);
  expect(picker()).toHaveTextContent('不佩戴');
  view.rerender(<View speaker="甲" room="B" cloud />);
  expect(picker()).toHaveTextContent('不佩戴');
  view.rerender(<View cloud />);
  const dialog = open();
  expect(dialog.queryByLabelText('自定义称号')).toBeNull();
  fireEvent.click(dialog.getByRole('checkbox'));
  submit();
  expect(screen.getByRole('article')).toHaveTextContent(/^甲$/);
  view.unmount();
  const restored = render(<View speaker="甲" cloud />);
  expect(picker()).toHaveTextContent('子爵');
  expect(screen.getByRole('article')).toHaveTextContent(/^甲$/);
  fireEvent.click(open().getByRole('checkbox'));
  submit();
  expect(screen.getByRole('article')).toHaveTextContent('甲公爵');
  restored.unmount();
  clearCloudMeetingStorage();
  render(<View speaker="甲" cloud />);
  expect(picker()).toHaveTextContent('不佩戴');
});

it('does not render a self-assigned title outside an unmetered discussion or on restricted messages', () => {
  const view = render(<SpeakerTitle message={message} withName/>);
  expect(view.container).toBeEmptyDOMElement();
  view.rerender(<SpeakerSignatureMode.Provider value="full">
    <SpeakerTitle message={{ ...message, restricted: true }} withName/>
    <SpeakerTitle message={{ ...message, readerPreview: true }} withName/>
    <SpeakerTitle message={{ ...message, parts: [] }} withName/>
  </SpeakerSignatureMode.Provider>);
  expect(view.container).toBeEmptyDOMElement();
});

it('keeps an unadorned local signature visible without adding a badge to author details', () => {
  const plain = { ...message, parts: [{ type: 'data' as const, id: 'local-origin',
    value: { format: 'gonglun-local-message', version: 1 } }] };
  const view = render(<SpeakerSignatureMode.Provider value="full">
    <SpeakerTitle message={plain} withName/><SpeakerTitle message={plain}/>
  </SpeakerSignatureMode.Provider>);
  expect(view.container).toHaveTextContent(/^甲$/);
  expect(view.container.querySelector('[data-speaker-title]')).toBeNull();
});

it('switches preset labels in the settings and keeps published bylines and free-form titles verbatim', async () => {
  render(<View speaker="甲" />);
  const dialog = open();
  fireEvent.click(dialog.getByRole('button', { name: /子爵/ }));
  await act(() => setLocale('en', false));
  expect(dialog.getByRole('button', { name: /Viscount/ })).toHaveAttribute('aria-pressed', 'true');
  expect(dialog.getByText('Viscount', { selector: 'bdi' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  const trigger = screen.getByRole('button', { name: /Speaker title/ });
  expect(trigger).toHaveTextContent('Viscount');
  expect(screen.getByRole('article')).toHaveTextContent('甲公爵');
  fireEvent.click(trigger);
  fireEvent.change(screen.getByLabelText('Custom title'), { target: { value: '登录' } });
  expect(screen.getByText('登录', { selector: 'bdi' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(trigger).toHaveTextContent('登录');
  await act(() => setLocale('zh-CN', false));
  expect(picker()).toHaveTextContent('登录');
});
