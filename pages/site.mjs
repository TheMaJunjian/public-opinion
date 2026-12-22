import { icon, drawing } from './icons.mjs';
import { choices, tally, voices } from './assets/model.mjs';

export const home = 'https://themajunjian.github.io/public-opinion/';
const app = 'https://gonglun.xyz/';
const source = 'https://github.com/TheMaJunjian/public-opinion/tree/codex/issue-first-discussions';

export function page(lang, assets, revision) {
  const en = lang === 'en';
  const t = (zh, english) => en ? english : zh;
  const url = home + (en ? 'en/' : '');
  const files = (en ? '../' : './') + assets;
  const title = t('公论 · 让争论有结果，让结论有依据', 'Gonglun · See the reasons behind the vote');
  const description = t(
    '用公论组织文字讨论、追溯理由、投票和结算。试着为一场例会投票，看贡献点怎样改变结果。无需登录。',
    'Explore a discussion in Gonglun, trace the reasons on both sides and try a two-round vote with contribution points. No sign-in needed.');
  const switcher = `<a class="language" data-language href="${en ? '../' : './en/'}" hreflang="${t('en','zh-CN')}" lang="${t('en','zh-CN')}">${icon('globe')}${t('English','中文')}</a>`;
  const logo = `<a class="logo" href="#top"><img alt="" width="38" height="38" src="${files}/gonglun.svg"><span lang="zh-CN">公论</span><b lang="en">Gonglun</b></a>`;
  const open = `<a class="button primary" href="${app}">${t('进入公论', 'Open Gonglun')}${icon('external')}</a>`;
  const repo = `<a class="source" href="${source}" lang="${lang}">${icon('code')}${t('GitHub 源码','Source on GitHub')}</a>`;
  const about = `<a href="${app}${t('about.html','about-en.html')}">${t('产品介绍','Product guide')}${icon('external')}</a>`;
  const features = [
    [t('把理由连起来','Follow each argument'), t('把引用、证据和反驳连回原文。点开一条分支，就能顺着它读下去。','Link a reply, source or objection to the exact claim it addresses. Follow one thread at a time.')],
    [t('用贡献点表态','Vote with points'), t('看每一方有多少人，也看大家愿意为判断投入多少贡献点。结算按点数计算。','Compare how many people are on each side with how many points they commit. Points decide the round.')],
    [t('让新证据改变结果','Revisit the outcome'), t('有了新证据，可以继续讨论和投票。下一轮按累计点数重算，保留上轮记录。','New evidence can change minds. The next round counts all points so far and keeps the earlier result on record.')],
  ];
  const faq = [
    [t('可以不登录就体验吗？','Can I try Gonglun without an account?'),
      t('可以。本页的示例只在浏览器里计算，不会提交发言或扣除账户点数。要在主站参与在线讨论，请先登录。','Yes. This example runs in your browser. It does not post anything or spend account points. Sign in on the main site to join a real discussion.')],
    [t('贡献点从哪里来？','Where do contribution points come from?'),
      t('贡献点是公论内部的计量单位。新账户从 0 点开始，登录并保持网页运行可以逐步积累。发言和投票会用到点数，提交前可以预览费用。点数不能提现。','These are units used inside Gonglun. A new account starts at zero and earns points over time while signed in with the page open. Posting and voting cost points. You can preview the cost before you confirm. Points cannot be cashed out.')],
    [t('人多的一方一定赢吗？','Does the side with more people always win?'),
      t('结算比较双方投入的贡献点。点数多的一方按各自投入比例分配双方的总点数。平局时各自取回投入，协议费不退。结算只反映参与者这一轮的判断，事实仍需要证据来核实。','The side with more points shares the whole pool in proportion to each contribution. A tie returns everyone’s stake. Protocol fees are separate and stay paid. The vote records a judgment. Factual claims still need evidence.')],
    [t('上一轮已经结算，为什么还能改变？','What happens to a previous payout?'),
      t('下一轮结算时，公论会先撤回上一轮的分配，再把新增投入和之前的投入合在一起重算。你可以展开示例里的分配明细，核对每个人分到的点数。','Gonglun reverses the previous payout and recalculates using every contribution, including new ones. Open the breakdown in the example to check what each person receives.')],
    [t('能用公论开文字会议吗？','Can I use Gonglun for a written meeting?'),
      t('可以。把议题写成提案，让成员针对原文补充材料、表态或提出异议。发起人可以把共识和分歧写成小结，方便后来的人回看。是否执行提案由参与者决定。','Yes. Start with a proposal. People can attach evidence, take a position or raise an objection. The author can summarize agreements and unresolved questions so others can catch up. The group decides what action to take.')],
  ];
  const start = tally(null, 0);
  const side = key => key === 'pro' ? t('支持','For') : t('反对','Against');
  const direction = key => key === 'pro' ? '↑' : '↓';
  const count = n => t(`${n} 人`, n === 1 ? '1 person' : `${n} people`);
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="theme-color" content="#faf8f0">
  <meta name="gonglun-revision" content="${revision}">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="zh-CN" href="${home}">
  <link rel="alternate" hreflang="en" href="${home}en/">
  <link rel="alternate" hreflang="x-default" href="${home}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:locale" content="${t('zh_CN','en_US')}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${home}${assets}/conversation.webp">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" type="image/svg+xml" href="${files}/gonglun.svg">
  ${en ? '' : `<link rel="preload" href="${files}/noto-serif-sc.woff2" as="font" type="font/woff2" crossorigin>`}
  <link rel="stylesheet" href="${files}/site.css">
  <script type="module" src="${files}/demo.mjs"></script>
</head>
<body id="top">
  <a class="skip" href="#main">${t('跳到正文','Skip to content')}</a>
  <header><div class="wrap mast">
    ${logo}
    <nav aria-label="${t('页面导航','On this page')}">
      <a href="#how">${t('如何运作','How it works')}</a>
      <a href="#demo">${t('互动体验','Try it')}</a>
      <a href="#faq">${t('常见问题','FAQ')}</a>
    </nav>
    <div class="tools">${switcher}${open}</div>
  </div></header>
  <main id="main">
    <section class="wrap hero" aria-labelledby="title">
      <div class="lead">
        <p class="eyebrow"><span class="signal" aria-hidden="true"><i></i><i></i><i></i></span>${t('文字讨论与协作决策','Written discussion &amp; group decisions')}</p>
        <h1 id="title">${t('让争论有结果，<br>让结论有<em>依据</em>。','See the reasons<br>behind the <em>vote.</em>')}</h1>
        <p class="intro">${t('公论把提案、证据和回应连成一张消息图。<wbr>看清双方的理由，再试着用一票改变结果。','Gonglun connects proposals, evidence and replies in a message graph. Explore both sides and see how each person’s vote shapes the outcome.')}</p>
        <div class="actions">
          <a class="button primary" href="#demo">${t('体验一场讨论','Try a discussion')}${icon('down')}</a>
          ${repo}
        </div>
      </div>
      <img class="art" src="${files}/conversation.webp" width="1419" height="1108" fetchpriority="high" alt="${t('三个人围桌讨论，发言气泡连接到一张选票。','Three people around a table, their comments connected to a vote.')}">
    </section>
    <section id="how" class="wrap features" aria-label="${t('如何运作','How it works')}">
      ${features.map(([label, text], i) => `<div>${drawing(i)}<div><h2>${label}</h2><p>${text}</p></div></div>`).join('\n      ')}
    </section>
    <section class="practice" id="demo" aria-labelledby="question"><div class="wrap">
      <div class="demo-heading">
        <div class="demo-label"><span>${t('互动体验','Interactive example')}</span>${t('无需登录，不发布，不扣点','No sign-in, posts or real points')}</div>
        <a class="jump" href="#vote" hidden>${t('去投票','Try voting')}${icon('down')}</a>
        <div class="switch" aria-label="${t('查看方式','View')}" role="group" hidden>
          <button type="button" aria-pressed="true" data-view="map">${icon('map')}${t('消息图','Graph')}</button>
          <button type="button" aria-pressed="false" data-view="list">${icon('list')}${t('时间线','Timeline')}</button>
        </div>
      </div>
      <div class="topic">
        <h2 id="question">${t('周五下午的例会，该取消吗？','Should we cancel the Friday meeting?')}</h2>
        <p>${t('小周提议先试四周，把周五下午留给专注工作。','Zhou suggests a four-week trial to give everyone Friday afternoons for focused work.')}</p>
      </div>
      <div class="replies" data-mode="map">
        <svg class="wires" aria-hidden="true" viewBox="0 0 800 60" preserveAspectRatio="none" fill="none">
          <path d="M400 1V9Q400 29 380 29H108Q91 29 91 46V60M400 1V9Q400 29 420 29H692Q709 29 709 46V60M311 29Q297 29 297 45V60M489 29Q503 29 503 45V60"/>
        </svg>
        <ol aria-label="${t('四条示例回应','Four example replies')}">
          ${voices.map(({ id, side: key, name, reason, points, minute }) => `<li class="voice ${key}" data-person="${id}">
            <div class="byline">
              <span class="avatar" aria-hidden="true">${t(name[0][0],name[1][0])}</span>
              <strong>${t(...name)}</strong><time>${minute}</time>
              <span class="position"><span aria-hidden="true">${direction(key)}</span> ${side(key)} · ${points}${t(' 点', ' pts')}</span>
            </div>
            <p>${t(...reason)}</p>
          </li>`).join('\n          ')}
        </ol>
      </div>
      <section class="vote" id="vote" aria-labelledby="prompt">
        <div class="score">
          <h3 id="score-title">${t('当前投入','Points in play')}</h3>
          <div class="values">
            ${['pro','con'].map(key => `<div class="${key}"><span>${side(key)} · <span id="${key}-people">${count(start.people[key])}</span></span>
              <strong id="${key}-points">${start.points[key]}</strong> ${t('点','pts')}</div>`).join('\n            ')}
          </div>
          <div class="bar" aria-hidden="true"><span></span></div>
          <p id="tally-note">${t('3 人支持，1 人反对。反对方投入更多，领先 5 点。','Three people support the proposal. A single opponent has put in more points and leads by 5.')}</p>
          <details id="breakdown" hidden>
            <summary>${t('查看分配明细','See the full breakdown')}</summary>
            <table aria-label="${t('本轮贡献点分配','Point allocation this round')}">
              <thead><tr>${[t('参与者','Voter'),t('立场','Side'),t('投入','Stake'),t('分配','Payout')].map(s=>`<th scope="col">${s}</th>`).join('')}</tr></thead>
              <tbody></tbody>
            </table>
            <p>${t('双方投入合计后按胜方的投入比例分配。先分整数，余点按小数部分从大到小补齐。平局各自取回投入。','The winning side shares the pool in proportion to each stake. Whole points are paid first, then the largest fractions get the leftover points. Ties return all stakes.')}</p>
          </details>
        </div>
        <div class="play">
          <div class="play-top">
            <p id="step">${t('模拟投票','Practice vote')}</p>
            <button type="button" id="reset" hidden>${icon('reset')}${t('重选','Start over')}</button>
          </div>
          <div role="status" aria-atomic="true">
            <h3 id="prompt">${t('你会怎么投？','How would you vote?')}</h3>
            <p id="story">${t('试投一票，看看你能否改变结果。每次表态另收 1 点模拟协议费。','Try a vote and see what changes. Each vote carries a separate 1-point simulated fee.')}</p>
            <dl id="receipt" hidden></dl>
          </div>
          <div class="choices" hidden>
            ${Object.entries(choices).map(([id, vote])=>`<button class="button ${vote.side}" type="button" data-pick="${id}"><span aria-hidden="true">${direction(vote.side)}</span>${side(vote.side)} ${vote.points}${t(' 点',' pts')}</button>`).join('\n            ')}
          </div>
          <button type="button" id="advance" class="button" hidden><span></span>${icon('right')}</button>
          <noscript>${t('例如，投 6 点支持会让支持方以 16 比 15 胜出。你分得 11 点，扣去投入和协议费，净增 4 点。启用 JavaScript 可亲自试投。','Six points for the proposal give it a 16–15 win. You receive 11 points, a net gain of 4 after your stake and fee. Enable JavaScript to try other outcomes.')}</noscript>
        </div>
      </section>
    </div></section>
    <section class="wrap questions" id="faq" aria-labelledby="faq-title">
      <div><h2 id="faq-title">${t('常见问题','Common questions')}</h2>
        <div class="guide">${about}</div>
      </div>
      <div>${faq.map(([q,a])=>`<details><summary>${q}${icon('plus')}</summary><p>${a}</p></details>`).join('\n      ')}</div>
    </section>
  </main>
  <footer><div class="wrap end">${logo}${repo}${switcher}${open}</div></footer>
</body>
</html>
`;
}
