/** Text only. The model can select a candidate and one of a few discourse
 * functions. It never receives author identifiers or a write capability. */
export type CommentCandidate = {
  id: string;
  text: string;
  role: 'native' | 'topic' | 'reply' | 'stance' | 'other';
  parentId?: string;
};
export type InferredIntent = '赞同' | '反对' | '补充' | '追问' | '回复' | '模型关联';
export type CommentMatch = {
  targetId: string;
  intent: InferredIntent;
  basis: 'context' | 'replyTo' | 'previous';
};
export type CommentMatcher = (text: string, candidates: readonly CommentCandidate[],
  options: { replyToId?: string; signal?: AbortSignal }) => Promise<CommentMatch | undefined>;
export type CommentWeights = { labels: string[]; bias: number[]; w: number[][]; grams: Record<string, number[]> };
type Vector = ArrayLike<number>;
export type CommentEncoder = (texts: string[], signal?: AbortSignal) => Promise<Vector[]>;

function dot(x: Vector, y: Vector) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
}

// Linear softmax head trained on normalized BGE vectors and character n-grams.
// The latter retain short negations which sentence similarity tends to lose.
function classify(weights: CommentWeights, text: string, x: Vector) {
  const logits = weights.w.map((w, k) => dot(w, x) + weights.bias[k]);
  const seen = new Set<string>();
  for (const part of text.split(/[^\u4e00-\u9fff+1]+/)) {
    for (let i = 0; i < part.length; i++) {
      for (let n = 1; n <= 4 && i + n <= part.length; n++) {
        const gram = part.slice(i, i + n);
        const w = weights.grams[gram];
        if (!w || seen.has(gram)) continue;
        seen.add(gram);
        for (let k = 0; k < logits.length; k++) logits[k] += w[k];
      }
    }
  }
  const best = Math.max(...logits);
  const confidence = 1 / logits.reduce((s, v) => s + Math.exp(v - best), 0);
  return { label: weights.labels[logits.indexOf(best)], confidence };
}

const reported = /(?:别人|有人|他|她|他们|她们|好多[人朋友]|朋友|大家|主播)(?:之前|刚才|刚刚|也|都)?(?:说|讲|认为|觉得|提到|赞同|反对|不同意|支持)|听说|据说|转述|转发|原话|[「『“"].+[」』”"]/;
const mixed = /(?:没|并非|并不|不是|谈不上|不代表|不等于).{0,4}(?:同意|反对|支持|赞成|认可|赞同)|不反对|不排斥|说不好|不确定|没想好|不好说|有利有弊|持保留|中立|无所谓|不置可否|看情况|支持.{0,6}反对|反对.{0,6}支持|但是|(?:^|[，。！？,!? ])不过|话虽|虽然|如果|要是|除非|[，,。]但|讽刺|呵呵|才怪/;
const dissent = /不(?:太|是很|怎么|大|能|想)?(?:支持|同意|赞[同成]|认可|认同|喜欢|接受|建议|需要|合理|靠谱|好|该|行|要)|反对|拒绝|千万别|没(?:有)?(?:必要|意思|意义)|算了吧|不值得|别(?:搞|做|弄)|没啥用/;
const approval = /支持|赞(?:同|成)|同意|认同|赞一个|举双手|我投|我选|[+]1|加一|说得对|说得好|有道理|没毛病|挺好|不错|太好了|好主意|靠谱|没问题|我也想要|我也要|就该|太需要|很有必要|我喜欢|挺合理|挺方便/;
const question = /[?？]|(?:吗|嘛|么|呢|咋|不)[啊呀哈吧哇~。!]*$|怎么|如何|咋办|咋弄|哪(?:里|儿|些|种|天|个|边|一)|啥时|为啥|为什么|几(?:次|个|天|点|年|月|号|时|位|周|人|分钟)|多少|多久|能否|是否|有没有|何时|什么时候|什么意思|能不能|会不会|行不行|是不是|要不要|支持不支持|同不同意|可不可以|算不算|给个例子/;
const addition = /补充|再加|加(?:个|一个|上)|再来个|还可以|同时也|顺便|顺带|另外|最好|建议|也得|也要|还得|别忘了|记得|可以再|再留|不妨|还要|再配|再给|再弄|再做|前提是/;
const chatter = /^(?:[啊哈哈嘿嘻哦嗯好呀嗨哇啦诶噢卧槽]+|[0-9]+|各位好|刚来|刚进来|来了|路过|主播好|晚上好|早上好|谢谢|我来啦|看不懂|没听清|卡了|打卡|签到|[^\p{L}\p{N}]+)[!~。]*$/u;

function inferIntent(text: string, prediction: ReturnType<typeof classify>, parent: CommentCandidate,
  addressed: boolean): InferredIntent {
  const { label, confidence } = prediction;
  const fallback = addressed ? '回复' : '模型关联';
  const negative = dissent.test(text);
  const positive = approval.test(text.replace(new RegExp(dissent.source, 'g'), ''));
  // A reported position, a conditional, or an open question isn't a ballot.
  const doubleNegative = /(?:不是|并非|并不|从没|不代表|不等于|没有)(?:说|真的|完全|很|我|一定|特别|很想){0,3}(?:不|没|反对|拒绝)/;
  if (reported.test(text) || mixed.test(text) || doubleNegative.test(text) || negative && positive) return fallback;
  if (question.test(text)) return '追问';
  if (addition.test(text.replace(/(?:这个|那条|这个好|的)建议/g,'')) && !negative) return '补充';
  if (label === '追问' && confidence >= .84) return '追问';
  if (label === '补充' && confidence >= .70) return '补充';
  if (!addressed && (parent.role === 'stance' || question.test(parent.text)
    || /(?:禁止|不许|取消|反对|不建议|不要|不支持|不得|不该|不能)/.test(parent.text)
      && !/(?:这(?:个|条|种)(?:提议|观点|想法|建议|说法)|说得对|楼上)/.test(text))) return fallback;
  if (label === '赞同' && !negative && confidence >= (positive ? .52 : .91)) return label;
  if (label === '反对' && !positive && confidence >= (negative ? .52 : .91)) return label;
  return fallback;
}

const trim = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const generic = /赞同|赞成|反对|支持|同意|认同|补充|我也|我觉得|我认为|觉得|这个|那个|这样|那样|这么|那么|说得|这个建议|那个建议|建议|希望|感觉|大家|有人|真的|主播|前面|楼上|还有|可以|可不可以|能不能|会不会|是不是|有没有|什么时候|现在|到底|怎么|为什么|一下|加个|一个|的确|真是|其实|但是|或者|需不需要|需要|完全|必须|应该|直接|功能|的话|最好|一下子|也要|还要|能否|还得|不要|没必要|没问题|好主意|有道理|想要|比较|非常|加一|不错|挺好|不行|问题|办法|开通了/g;
// A second, shorter lookup prevents a long reason from hiding the subject.
// Keep the original for classification and for the message itself.
function subject(text: string) {
  return text.replace(/boss/gi, '首领').replace(/拾取|捡起/g, '捡').replace(/關閉|关掉/g,'关闭')
    .replace(generic, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const common = new Set(['自动','手动','模式','增加','减少','操作','设置','用户','规则','相关','时间','使用','人选','开始','一起','游戏','我们','他们','别人','自己','一个','就是','只能','真的','才能','知道','想法','如果','不太','优先','方案','选择','这种','感觉','时候','一定','今天','昨天','刚才','刚刚','现在','到底','这里','从来']);
function keys(s: string) {
  const grams = new Set<string>();
  for (const part of s.split(' ')) {
    for (let i = 1; i < part.length; i++) {
      const pair = part.slice(i - 1, i + 1);
      if (!common.has(pair)) grams.add(pair);
    }
  }
  return grams;
}

function rank(text: string, items: readonly CommentCandidate[], vectors: Vector[]) {
  // Concurrent viewers often start with the very same sentence. A repetition
  // is poor evidence that the second person is addressing the first. Ignore
  // such echoes as possible targets and score the actual subject again.
  const opening = (s:string) => s.split(/[。!?;；]/,1)[0].trim();
  const head = opening(text);
  // Do not let a shared sign-off or a reason after the full stop pick a
  // different topic. Keep the full message for intent and ambiguity checks.
  const repeated = head.length>=5 && keys(subject(head)).size>=2;
  const clause = head.split(',',1)[0];
  const opinion = approval.test(clause)||dissent.test(clause);
  const core = subject(clause.replace(dissent,' ').replace(approval,' '));
  const focus = repeated ? subject(head) : subject(text);
  const query = keys(focus);
  const phrases = items.map(c => subject(trim(c.text)));
  const anchors = phrases.map(keys);
  const triples = focus.split(' ').flatMap(s=>Array.from({length:Math.max(0,s.length - 2)},(_,i)=>s.slice(i,i+3)));
  const candidates = items.map((candidate, i) => {
    const hits = [...query].filter(g => anchors[i].has(g));
    const overlap = hits.length / Math.max(1, Math.min(query.size, anchors[i].size));
    const similarity = dot(vectors[0], vectors[i + 1]);
    const score = similarity * .60 + .16 * overlap + .11 * Math.min(3, hits.length)
      + (hits.length && triples.some(t=>phrases[i].includes(t)) ? .09 : 0)
      + (i / items.length) * .008;
    return { candidate, score, similarity, hits };
  });
  // Don't attach a new reaction to a previous voter's echo. If the comment
  // mentions a detail introduced in a reply it can target that reply directly.
  const byId = new Map(candidates.map(c => [c.candidate.id, c]));
  for (const item of candidates) {
    const parent = item.candidate.parentId && byId.get(item.candidate.parentId);
    if (!parent) continue;
    if (item.hits.every(g => parent.hits.includes(g))) {
      item.score -= item.candidate.role === 'stance' ? .22 : .11;
    } else if (item.candidate.role === 'stance') item.score -= .08;
  }
  const anchorTerms = keys(core);
  const topics = opinion && anchorTerms.size ? candidates.filter(item=>
    (item.candidate.role==='topic'||item.candidate.role==='native') &&
    item.similarity>=.40 && item.hits.some(g=>anchorTerms.has(g)) && opening(trim(item.candidate.text))!==head) : [];
  const likelyTopic = topics.length>0;
  // A unique proposal containing the whole named subject is stronger than
  // a different viewer reacting to it. A new detail or two matching proposals
  // still requires normal ranking. Explicit reply and "楼上" bypass ranking.
  if (anchorTerms.size>=2 && !mixed.test(text) && !reported.test(text)) {
    const exact = topics.filter(({candidate,hits})=>
      !approval.test(candidate.text) && !dissent.test(candidate.text) && !question.test(candidate.text) &&
      [...anchorTerms].every(g=>hits.includes(g)));
    if(exact.length===1) return exact[0].candidate;
  }
  const eligible = candidates.filter(item=>{
    if (repeated && opening(trim(item.candidate.text))===head) return false;
    const parent = item.candidate.parentId && byId.get(item.candidate.parentId);
    if (likelyTopic && !item.hits.some(g=>anchorTerms.has(g))) return false;
    if (likelyTopic && parent && item.candidate.role==='stance' && parent.hits.some(g=>anchorTerms.has(g)) &&
      item.hits.filter(g=>anchorTerms.has(g)).every(g=>parent.hits.includes(g))) return false;
    // An explicit opinion on an identified subject belongs with the subject.
    // Preserve a specific reply about a detail unique to the earlier voter.
    if (parent && item.candidate.role==='stance' && parent.hits.length && !question.test(text)
      && (approval.test(text)||dissent.test(text)) && item.hits.every(g=>parent.hits.includes(g))) return false;
    return true;
  });
  const [best, next] = eligible.sort((a, b) => b.score - a.score);
  if (!best) return;
  const gap = next ? best.score - next.score : 1;
  if (!best.hits.length) {
    if (best.similarity < .78 || gap < .044) return;
  } else {
    if (best.similarity < (best.hits.length > 1 ? .33 : .405) || gap < .038) return;
    // Two different subjects in a single comment do not imply a ballot for
    // either one, even if one of the subjects has the better embedding.
    if (next && next.hits.length && next.hits.some(g => !best.hits.includes(g)) &&
      /都|各自|和|跟|以及|还有|还是|或者|分别|、/.test(text) && best.candidate.parentId !== next.candidate.id) return;
  }
  return best.candidate;
}

export function createCommentMatcher(encode: CommentEncoder, weights: CommentWeights): CommentMatcher {
  return async (raw, candidates, { replyToId, signal }) => {
    signal?.throwIfAborted();
    const text = trim(raw);
    if (!text || !candidates.length || text.length > 92 || chatter.test(text)) return;
    const explicit = replyToId ? candidates.find(c => c.id === replyToId) : undefined;
    if (replyToId && !explicit) return;
    const previous = /^(?:我也?|确实)?(?:赞成|同意|支持|反对|不同意|不支持|认同|回复)?楼上(?:的|说|讲|[，,。! ]|$)/.test(text);
    const direct = explicit || (previous && candidates.at(-1));
    if (!direct && (!subject(text) || /^(?:这个|那个|这样|那样|这|那|我|我也|好|我觉得|确实|真的|完全|强烈|必须|非常|大家)*(?:支持|反对|赞成|赞同|不支持|不同意|不行|可以|没必要|没问题|同意|好主意|不错|同感|有道理|加一|\+1|没毛病)[呀啊吧!。~]*$/.test(text))) return;
    const firstClause = text.split(/[,。!]/,1)[0];
    const reason = firstClause.length >= 3 && firstClause !== text && (approval.test(firstClause) || dissent.test(firstClause));
    const texts = [text, ...(direct ? [] : candidates.map(c => trim(c.text).slice(0, 94))), ...(reason ? [firstClause] : [])];
    const vectors = await encode(texts, signal);
    signal?.throwIfAborted();
    if (vectors.length !== texts.length || vectors.some(v => v?.length !== weights.w[0].length || !Number.isFinite(v[0])))
      throw new Error('本地语义向量不可用');
    const parent = direct || rank(text, candidates, vectors);
    if (!parent) return;
    let prediction = classify(weights, text, vectors[0]);
    if (reason && prediction.confidence < .72) {
      const focus = classify(weights,firstClause,vectors.at(-1)!);
      if (focus.confidence > .85 && (focus.label === prediction.label || prediction.label === '其他')) prediction = focus;
    }
    return { targetId: parent.id, intent: inferIntent(text, prediction, parent, !!direct),
      basis: explicit ? 'replyTo' : previous ? 'previous' : 'context' };
  };
}
