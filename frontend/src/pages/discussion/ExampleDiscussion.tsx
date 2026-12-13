import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DiscussionBalance, DiscussionSide } from '@gonglun/core';
import ParticipationPanel from './ParticipationPanel';

const supporters = [{ username: '陈果', points: 4 }, { username: '林然', points: 3 }, { username: '阿余', points: 3 }];
const opponents = [{ username: '小齐', points: 15 }];
const side = (contributors: DiscussionSide['contributors']) => ({
  contributors, people: contributors.length, points: contributors.reduce((sum, person) => sum + person.points, 0),
});
const voices = [
  ['林然', '支持', '上个月有三次例会只是在轮流读周报，提前写下来就够了。'],
  ['小齐', '反对', '取消例会可能拖慢跨组决策。建议保留每周一次、十五分钟的协调时间。'],
  ['陈果', '支持', '可以试四周，再比较开会时长和跨组问题等待时间。'],
  ['阿余', '支持', '如果紧急问题可以随时发起短会，我赞成。'],
];

/** A self-contained example. Its controls have no command or account dependencies. */
export default function ExampleDiscussion() {
  const [choice, setChoice] = useState<'pro' | 'con'>();
  const me = { username: '你（模拟）', points: 6 };
  const stance: DiscussionBalance = {
    pro: side(choice === 'pro' ? [me, ...supporters] : supporters),
    con: side(choice === 'con' ? [...opponents, me] : opponents),
    status: 'open', result: null, people: choice ? 5 : 4, endsAt: null,
  };
  const value: DiscussionBalance = { pro: side([{ username: '小周', points: 1 }]), con: side([]),
    people: 1, status: 'open', result: null, endsAt: null };
  return <div className="discussion-grid">
    <article className="reader-card discussion-original">
      <div className="reader-byline"><strong>互动示例</strong><span>仅在本页模拟，不发布、不扣点</span></div>
      <h1>周五下午要不要取消组内例会？</h1>
      <p className="discussion-body">小周提议把周五下午留给专注工作，先试行四周。</p>
      <p className="reader-correction">这里有 3 人支持、1 人反对，按点数却是反对方领先。试着投入 6 点，看看结果如何变化。</p>
    </article>
    <aside className="discussion-aside"><ParticipationPanel page={{ stance, value }} simulated /></aside>
    <section className="reader-card discussion-body-area" aria-label="模拟表态">
      <div className="reader-actions">
        <button type="button" data-action="agree" aria-pressed={choice === 'pro'} onClick={() => setChoice('pro')}>支持 6 点</button>
        <button type="button" data-action="disagree" aria-pressed={choice === 'con'} onClick={() => setChoice('con')}>反对 6 点</button>
        <button type="button" disabled={!choice} onClick={() => setChoice(undefined)}>重置</button>
      </div>
      <p className="reader-note reader-trial" role="status">{!choice ? '你可以反复切换。模拟投入只影响这个示例。' :
        choice === 'pro' ? '支持方从 10 点变为 16 点，领先 1 点。这个结果还不能决定是否取消例会。' :
          '反对方从 15 点变为 21 点。支持的人仍更多，反对方的点数更高。'}</p>
      <h2>他们的理由</h2>
      {voices.map(([name, opinion, text]) => <article key={name} className="discussion-response" data-kind={opinion === '支持' ? 'agree' : 'disagree'}>
        <div className="reader-byline"><strong>{name}</strong><span>{opinion}</span></div><p>{text}</p>
      </article>)}
      <Link className="reader-primary" to="/discussion?new=1" state={{ fromDiscussion: true }}>起草自己的讨论</Link>
    </section>
  </div>;
}
