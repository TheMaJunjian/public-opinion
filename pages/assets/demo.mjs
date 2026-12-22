import { choices, challenge, fee, readState, tally } from './model.mjs';

const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const state = readState(location.search);
const t = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
const count = n => t(`${n} 人`, n === 1 ? '1 person' : `${n} people`);
const points = n => t(`${n} 点`, `${n} ${n === 1 ? 'pt' : 'pts'}`);
const signed = n => (n < 0 ? '−' : n > 0 ? '+' : '') + points(Math.abs(n));
const side = key => key === 'pro' ? t('支持', 'For') : t('反对', 'Against');
const vertices = all('.voice');
const sequence = [...vertices].sort((a,b) => a.querySelector('time').textContent.localeCompare(b.querySelector('time').textContent));
const otherLanguage = new URL($('[data-language]').href);
const original = Object.fromEntries(['step','prompt','story','tally-note'].map(id => [id, $('#' + id).textContent]));

// Only finite demo choices cross language boundaries. Ignore all other query and hash data.
function syncLinks(anchor) {
  const dest = new URL(otherLanguage);
  if (state.view === 'list') dest.searchParams.set('view', 'list');
  if (state.pick) {
    dest.searchParams.set('pick', state.pick);
    dest.searchParams.set('round', state.round);
  }
  if (anchor) {
    // Keep refresh and the language switch in sync, including after a reset.
    history.replaceState(null, '', location.pathname + dest.search + anchor);
  }
  if (['#how','#demo','#vote','#faq'].includes(location.hash)) dest.hash = location.hash;
  else if (state.pick) dest.hash = 'vote';
  else if (state.view === 'list') dest.hash = 'demo';
  for (const link of all('[data-language]')) link.href = dest.href;
}

function renderView() {
  $('.replies').dataset.mode = state.view;
  $('.replies ol').replaceChildren(...(state.view === 'list' ? sequence : vertices));
  for (const button of all('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
}
function receipt(lines) {
  const dl = $('#receipt');
  dl.replaceChildren();
  for (const [label,value] of lines) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = signed(value);
    dl.append(dt,dd);
  }
}
function breakdown(rows) {
  const body = $('#breakdown tbody');
  body.replaceChildren();
  for (const row of rows) {
    const tr = body.insertRow();
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = t(...row.name);
    tr.append(name);
    for (const n of [side(row.side), row.points, row.payout]) tr.insertCell().textContent = n;
    if (row.id === 'me') tr.classList.add('own');
  }
}

function renderVote() {
  const { pick, round } = state;
  const result = tally(pick, round);
  const { points: score, people, leader, total, settled, cost, net } = result;
  for (const key of ['pro','con']) {
    $('#' + key + '-people').textContent = count(people[key]);
    $('#' + key + '-points').textContent = score[key];
  }
  $('.bar span').style.width = (100 * score.pro / total) + '%';
  const diff = Math.abs(score.pro - score.con);
  const label = leader === 'tie' ? t('双方持平', 'The sides are tied')
    : t(`${side(leader)}方${settled ? '胜出' : '领先'} ${diff} 点`, `${side(leader)} ${settled ? 'wins' : 'leads'} by ${points(diff)}`);
  $('#score-title').textContent = settled ? t(`第 ${round} 轮结算`, `Round ${round} results`) : t('当前投入','Points in play');
  $('#tally-note').textContent = t(`${label}。双方共投入 ${total} 点。`, `${label}. Total stake: ${total} points.`);
  $('#breakdown').open = false;
  $('#breakdown').hidden = !settled;
  if (settled) breakdown(result.rows);
  $('#reset').hidden = !pick || round === 2;
  $('#receipt').hidden = !pick;
  $('.choices').hidden = Boolean(pick);
  $('#advance').hidden = !pick;
  if (!pick) {
    for (const [key,value] of Object.entries(original)) $('#' + key).textContent = value;
    receipt([]);
    return;
  }
  const vote = choices[pick];
  const lines = [[t(`投入 ${vote.points} 点 ＋ 协议费 ${fee} 点`, `Stake ${vote.points} + fee ${fee}`), -cost]];
  if (!round) {
    $('#step').textContent = t('表态后','Your vote');
    $('#prompt').textContent = t(`你投了 ${vote.points} 点${side(vote.side)}`, `You put ${vote.points} points ${side(vote.side).toLowerCase()} the proposal`);
    $('#story').textContent = t(`支持 ${score.pro} 点，反对 ${score.con} 点。现在结算，你能分到多少？`, `${score.pro} points for, ${score.con} against. What would you receive if the round ended now?`);
    $('#advance span').textContent = t('结算第一轮','Settle round 1');
  } else {
    const first = round === 1 ? result : tally(pick, 1);
    lines.push([t('第一轮分配','Round 1 payout'),first.payout]);
    $('#step').textContent = round === 1 ? t('第一轮','Round 1') : t('第二轮','Round 2');
    $('#prompt').textContent = leader === 'tie' ? t('平局，退回投入','A tie returns your stake') :
      t(`${side(leader)}方胜出`, leader === 'pro' ? 'The proposal wins' : 'The proposal loses');
    if (round === 1) {
      $('#story').textContent = leader === 'tie'
        ? t('双方各 15 点。你收回 5 点，协议费不退。','Both sides have 15 points. You get 5 back. The fee still applies.')
        : t(`你分到 ${first.payout} 点，其中 ${vote.points} 点是原投入。再来一位参与者，结论还一样吗？`, `You get ${first.payout} points back, including your ${vote.points}-point stake. What if one more person votes?`);
      $('#advance span').textContent = t('再看下一轮','See the next round');
    } else {
      const other = vote.side === 'pro' ? 'con' : 'pro';
      $('#story').textContent = t(`小周向${side(other)}方投入 ${challenge} 点。先撤回上一轮分配，再按累计点数重算。你没有再次投入。`,
        `Zhou adds ${challenge} points ${side(other).toLowerCase()} the proposal. Round 1 payouts are reversed and the whole pool is split again. You didn’t spend any more points.`);
      lines.push([t('撤回上轮分配','Reverse round 1'),-first.payout],[t('第二轮分配','Round 2 payout'),result.payout]);
      $('#advance span').textContent = t('重新体验','Try again');
    }
  }
  lines.push([t('模拟净变化','Net change'),net]);
  receipt(lines);
}

function choose(pick, round = 0) {
  Object.assign(state,{ pick, round });
  renderVote();
  syncLinks('#vote');
  const target = pick ? $('#advance') : $('[data-pick]');
  target.focus({preventScroll:true});
  const board = $('#vote').getBoundingClientRect();
  if (board.top < 10 || board.bottom > innerHeight - 10) {
    if (board.height < innerHeight - 32) $('#vote').scrollIntoView({block:'center'});
    else $('.play').scrollIntoView({block:'nearest'});
  }
}
for (const button of all('[data-view]')) {
  button.addEventListener('click', () => {
    state.view = button.dataset.view;
    renderView();
    syncLinks('#demo');
  });
}
for (const button of all('[data-pick]')) button.addEventListener('click', () => choose(button.dataset.pick));
$('#reset').addEventListener('click', () => choose(null));
$('#advance').addEventListener('click', () => state.round === 2 ? choose(null) : choose(state.pick, state.round + 1));
window.addEventListener('popstate', () => {
  Object.assign(state, readState(location.search));
  renderView();
  renderVote();
  syncLinks();
});
$('.switch').hidden = false;
$('.jump').hidden = false;
renderView();
renderVote();
syncLinks();
