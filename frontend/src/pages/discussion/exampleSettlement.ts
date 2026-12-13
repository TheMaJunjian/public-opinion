import { allocateByWeight, DEFAULT_RULES, participationCost, type DiscussionBalance, type DiscussionSide } from '@gonglun/core';

export const choices = [
  { direction: 'pro', points: 6 }, { direction: 'con', points: 6 }, { direction: 'pro', points: 5 },
] as const;
export type Choice = typeof choices[number];
export type Stage = 0 | 1 | 2;
const mine = '你（模拟）';
const supporters = [{ username: '陈果', points: 4 }, { username: '林然', points: 3 }, { username: '阿余', points: 3 }];
const opponents = [{ username: '小齐', points: 15 }];

function side(contributors: DiscussionSide['contributors']): DiscussionSide {
  return { contributors: [...contributors].sort((a, b) => b.points - a.points),
    people: contributors.length, points: contributors.reduce((sum, person) => sum + person.points, 0) };
}

export const exampleValue: DiscussionBalance = { pro: side([{ username: '小周', points: 1 }]), con: side([]),
  people: 1, status: 'open', result: null, endsAt: null };

function distribute(pro: DiscussionSide, con: DiscussionSide) {
  const result = pro.points === con.points ? 'tie' : pro.points > con.points ? 'pro' : 'con';
  const total = pro.points + con.points;
  const people = [...pro.contributors.map(row => ({ ...row, direction: 'pro' })),
    ...con.contributors.map(row => ({ ...row, direction: 'con' }))];
  const winners = people.filter(row => result === 'tie' || row.direction === result);
  // Each sample participant made exactly one contribution. For a real
  // discussion the reader only displays distributions recorded by the server.
  const amounts = allocateByWeight(total, winners.map(({ username, points }) =>
    ({ userId: username, messageId: username, weight: points })), '模拟分配');
  const paid = new Map(amounts.map(row => [row.userId, row.amount]));
  return { total, result, payout: paid.get(mine) ?? 0,
    rows: people.map(row => ({ ...row, payout: paid.get(row.username) ?? 0 })) } as const;
}

export function rehearse(choice: Choice | undefined, stage: Stage) {
  const agree = choice?.direction === 'pro';
  const pro = [...supporters], con = [...opponents];
  if (choice) (agree ? pro : con).push({ username: mine, points: choice.points });
  const first = stage > 0 && choice ? distribute(side(pro), side(con)) : undefined;
  if (stage === 2) (agree ? con : pro).push({ username: '小周', points: 12 });
  const second = stage === 2 ? distribute(side(pro), side(con)) : undefined;
  const last = second ?? first;
  const stance: DiscussionBalance = {
    pro: side(pro), con: side(con), people: pro.length + con.length,
    status: last ? 'settled' : 'open', result: last?.result ?? null, endsAt: null,
    hasPreviousRound: !!second,
    mine: choice && {
      pro: agree ? choice.points : 0, con: agree ? 0 : choice.points, currentStake: second ? 0 : choice.points,
      payout: last?.payout, priorPayout: second && first?.payout,
    },
  };
  const cost = choice && participationCost(agree ? 'agree' : 'disagree', false, choice.points, DEFAULT_RULES);
  return { stance, first, second, last, cost };
}
