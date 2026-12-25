import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import {ReadingFolds,FoldActions,FoldButton,useReadingFolds} from '../components/ReadingFold';
import MessageBody from '../components/MessageBody';
import type {DemoMessage} from '../utils/modelBridge';

const messages:DemoMessage[]=['first','second'].map(id=>({id,author:'A',kind:'normal',content:id+'\ncontinuation',createdAt:''}));
function Viewer({scope}:{scope:string}){
  const state=useReadingFolds(scope,new Map([['first','READ'],['second','UNREAD']]),messages);
  return <ReadingFolds.Provider value={state}>
    <FoldActions/>
    {messages.map(m=><section key={m.id}><FoldButton message={m}/><MessageBody message={m}>Full {m.id}</MessageBody></section>)}
    <button onClick={()=>state.reveal('first')}>jump</button>
  </ReadingFolds.Provider>;
}
afterEach(()=>{cleanup();localStorage.clear()});
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
it('folds only read text and keeps the title available for navigation',()=>{
  render(<Viewer scope="a"/>);
  click('收起已读');
  expect(screen.getByText('first')).toBeVisible();
  expect(screen.getByText('Full second')).toBeVisible();
  click('仅显示标题');
  expect(screen.queryByText('first')).toBeNull();
  click('jump');
  expect(screen.getByText('Full first')).toBeVisible();
});
it('persists locally across remounts, isolates scopes and can expand all',()=>{
  render(<Viewer scope="a"/>).unmount();
  const view=render(<Viewer scope="a"/>);
  click('收起已读');
  view.unmount();
  const next=render(<Viewer scope="b"/>);
  expect(screen.getByText('Full first')).toBeVisible();
  next.rerender(<Viewer scope="a"/>);
  expect(screen.getByText('first')).toBeVisible();
  click('全部展开');
  expect(screen.getByText('Full first')).toBeVisible();
});
