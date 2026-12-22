// Drafts can outlive a language change. Preview, the cost estimate and the
// final command must all read the same fields, in either language.
export function delegationFields(content: string, fulfill: boolean) {
  // A description may itself contain text such as "核查数量=500". Only
  // standalone fields set a reward, and two aliases cannot compete for it.
  const fields = content.split(/[\r\n;；]/).map(part => /^([^=:：]+)[=:：](.*)$/.exec(part.trim()));
  let ambiguous = false;
  const field = (...names: string[]) => {
    const matches = fields.filter(match => match && names.includes(match[1].trim().toLowerCase()));
    if (matches.length > 1) ambiguous = true;
    return matches[0]?.[2].trim() || undefined;
  };
  const amountText = field('报酬数量', '数量', 'rewardamount');
  const ratioText = field('报酬比例', '比例', 'rewardratio');
  const description = fulfill ? field('完成说明', 'completion') : field('委托内容', 'task');
  const amount = amountText ? Number(amountText) : undefined;
  const ratio = ratioText ? Number(ratioText.replace(/%$/, '')) : undefined;
  const validReward = !ambiguous && (fulfill
    ? amount === undefined && ratio === undefined
    : amount !== undefined && Number.isSafeInteger(amount) && amount > 0 && ratio === undefined);
  return { amount, ratio, description, validReward };
}
