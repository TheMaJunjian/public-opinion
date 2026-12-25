// The only format the static channel accepts. No free text, URLs, filenames, users,
// model names or summaries. The order of the numeric vocabulary is part of v1.
export const vocabulary=['未判定','提问','回答','补充','质疑','支持','举例','替代方案','进展']
export const isKey=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
// Same v1 tuple format for short and whole threads. A canonical tuple
// contains one 64-byte lowercase hash and three bounded integers.
export const maxRows=1000
// A completed graph must remain readable when new posts arrive. This
// allowance is read-only and does not relax model, import or upload bounds.
export const maxReadablePosts=2000
export const maxBytes=84000
export const maxGraphs=4096
export const flatLimit=64
export function catalogFor(keys,partition=true){
  if(!validList(keys))throw Error('目录格式或数量无效。')
  const buckets=new Map()
  if(!partition||keys.length<=flatLimit)return {directory:keys,buckets}
  const mask=Array(256).fill('0')
  for(const key of keys){
    const prefix=key.slice(0,2)
    mask[parseInt(prefix,16)]='1'
    if(!buckets.has(prefix))buckets.set(prefix,[])
    buckets.get(prefix).push(key)
  }
  return {directory:{parts:mask.join('')},buckets}
}
export const validParts=value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===1&&typeof value.parts==='string'&&/^[01]{256}$/.test(value.parts)
export async function hash(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
export const pageKey=url=>hash('gonglun:page:1:'+url.toLowerCase())
// Accept only a canonical array. Targets are one-based row references, not user IDs.
// line -1 is a dependency with no extract (e.g. a quote-only message).
export function validRows(rows){
  if(!Array.isArray(rows)||!rows.length||rows.length>maxRows)return false
  const seen=new Set()
  let active=false
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==4)return false
    const [key,line,tag,target]=row
    if(!isKey(key)||seen.has(key)||!Number.isInteger(line)||line< -1||line>55||
      !Number.isInteger(tag)||tag<0||tag>=vocabulary.length||
      !Number.isInteger(target)||target<0||target>seen.size||
      (target===0)!==(tag===0)||(line<0&&tag!==0))return false
    if(line>=0)active=true
    seen.add(key)
  }
  return active
}
export const validList=list=>Array.isArray(list)&&list.length<=maxGraphs&&
  list.every(isKey)&&new Set(list).size===list.length
const supportedScope=scope=>typeof scope==='string'&&
  /^(?:github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}|news\.ycombinator\.com)$/.test(scope)&&!/\/\.{1,2}$/.test(scope)
export function validChannel(c){
  if(!c||typeof c.origin!=='string'||typeof c.scope!=='string'||Object.keys(c).length!==2)return false
  if(c.scope!=='public'&&!supportedScope(c.scope))return false
  if(c.origin==='http://127.0.0.1:18948')return true
  try{
    const url=new URL(c.origin)
    return url.protocol==='https:'&&url.origin===c.origin&&!url.port&&/^[a-z0-9.-]+$/.test(url.hostname)
  }catch{return false}
}
// 'public' covers only sites with a shipped adapter. It is never an arbitrary
// host wildcard, and the page script must still positively verify visibility.
export const covers=(channel,scope)=>validChannel(channel)&&supportedScope(scope)&&
  (channel.scope===scope||channel.scope==='public')
export const sameChannel=(a,b)=>!!(validChannel(a)&&validChannel(b)&&a.origin===b.origin&&a.scope===b.scope)
