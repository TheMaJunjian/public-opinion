// The same example and point amounts as the app's exampleSettlement.ts.
// Each person makes one contribution. Only the simulated voter pays a fee here.
export const voices = [
  { id: 'chen', side: 'pro', points: 4, minute: '09:12', name: ['陈果', 'Chen Guo'],
    reason: ['试四周吧。比较一下开会花了多久，跨组问题又等了多久。', 'Try it for four weeks. Track time in meetings and time spent waiting for other teams.'] },
  { id: 'lin', side: 'pro', points: 3, minute: '09:02', name: ['林然', 'Lin Ran'],
    reason: ['上个月有三次例会只是轮流念周报，提前写下来就够了。', 'Three meetings last month were just people reading their updates aloud. Write them down instead.'] },
  { id: 'yu', side: 'pro', points: 3, minute: '09:18', name: ['阿余', 'Yu'],
    reason: ['只要碰上急事还能随时开个短会，我就赞成。', 'I’m in, as long as we can still call a quick meeting when something urgent comes up.'] },
  { id: 'qi', side: 'con', points: 15, minute: '09:06', name: ['小齐', 'Qi'],
    reason: ['取消例会可能拖慢跨组决策。每周留十五分钟协调，怎么样？', 'Decisions across teams could take longer. Could we keep fifteen minutes a week to coordinate?'] },
];

export const choices = {
  for: { side: 'pro', points: 6 },
  against: { side: 'con', points: 6 },
  draw: { side: 'pro', points: 5 },
};
export const fee = 1;
export const challenge = 12;

export function readState(search) {
  const params = new URLSearchParams(search);
  const pick = params.get('pick');
  const valid = Object.hasOwn(choices, pick);
  const stage = params.get('round');
  return {
    view: params.get('view') === 'list' ? 'list' : 'map',
    pick: valid ? pick : null,
    round: valid && (stage === '1' || stage === '2') ? Number(stage) : 0,
  };
}

export function tally(pick, round) {
  const vote = Object.hasOwn(choices, pick) ? choices[pick] : null;
  const rows = voices.map(({ id, name, points, side }) => ({ id, name, points, side, payout: 0 }));
  if (vote) rows.push({ id: 'me', name: ['你', 'You'], ...vote, payout: 0 });
  if (vote && round === 2) rows.push({ id: 'zhou', name: ['小周', 'Zhou'], points: challenge,
    side: vote.side === 'pro' ? 'con' : 'pro', payout: 0 });
  const points = { pro: 0, con: 0 };
  const people = { pro: 0, con: 0 };
  for (const row of rows) {
    people[row.side]++;
    points[row.side] += row.points;
  }
  const total = points.pro + points.con;
  const leader = points.pro === points.con ? 'tie' : points.pro > points.con ? 'pro' : 'con';
  const settled = Boolean(vote && round > 0);
  if (settled) {
    // Split the whole pool by weight using largest remainders. A tie refunds stakes.
    const winners = rows.filter(row => leader === 'tie' || row.side === leader);
    const weight = leader === 'tie' ? total : points[leader];
    const remainder = row => row.points * total % weight;
    let left = total;
    for (const row of winners) {
      row.payout = Math.floor(row.points * total / weight);
      left -= row.payout;
    }
    winners.sort((a, b) => remainder(b) - remainder(a) || a.id.localeCompare(b.id));
    for (let i = 0; i < left; i++) winners[i].payout++;
  }
  const payout = rows.find(row => row.id === 'me')?.payout ?? 0;
  const cost = vote ? vote.points + fee : 0;
  return { points, people, total, leader, rows, payout, cost, net: payout - cost, settled };
}
