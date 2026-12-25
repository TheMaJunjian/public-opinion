// The public extension has no directory secret. Readers and contributors
// always use the origin installed by the packager, never one supplied by a page.
import {isKey,maxRows,validRows,sameChannel} from './graph.mjs'

export const publicDirectory=Object.freeze({scope:'public',origin:'https://gonglun-index.gonglun-lens.workers.dev'})
export const communityEnabled=channel=>sameChannel(channel,publicDirectory)
export const contributorOrigin='chrome-extension://nkfihmkldbneheikmobgleihefdaclpo'

// References are 1-based positions. An existing row, including its relative
// position and target, is immutable. A dependency with no reading may be
// filled in later. No author can delete or reinterpret someone else's result.
export function extendsIndex(previous,next){
  if(!validRows(previous)||!validRows(next)||next.length<previous.length)return false
  let added=next.slice(previous.length).some(row=>row[1]>=0)
  for(let i=0;i<previous.length;i++){
    const [id,line,tag,target]=previous[i],row=next[i]
    if(row[0]!==id)return false
    if(line<0&&row[1]>=0){added=true;continue}
    if(line!==row[1]||tag!==row[2]||target!==row[3])return false
  }
  return added
}

// Rebase the current, verified readings onto the immutable *stored* order.
// Deleted/edited source text may have made some old fingerprints unmatchable.
// Keep them inert; never republish a replacement for the old meaning.
export function appendReadings(previous,contribution){
  if(!validRows(contribution)||previous&&!validRows(previous))throw Error('关系索引格式无效。')
  if(!previous)return contribution
  const merged=previous.map(row=>[...row])
  const byKey=new Map(merged.map((r,i)=>[r[0],i+1]))
  for(const [id,line,tag,oldPosition] of contribution){
    const target=oldPosition?byKey.get(contribution[oldPosition-1][0]):0
    if(target===undefined)throw Error('关系目标未能核对。')
    const at=byKey.get(id)
    if(at){
      if(merged[at-1][1]===-1&&line>=0&&target<at)merged[at-1]=[id,line,tag,target]
      continue
    }
    if(merged.length>=maxRows)throw Error('该图的共享索引已满，本次结果保留在本机。')
    byKey.set(id,merged.length+1)
    merged.push([id,line,tag,target])
  }
  if(!validRows(merged))throw Error('新增关系没有通过校验。')
  return extendsIndex(previous,merged)?merged:null
}

export function contributionHeaders(previous){
  if(previous!==null&&!isKey(previous))throw Error('目录版本无效。')
  return {'Content-Type':'application/json','X-Gonglun-Protocol':'relations-v1',
    ...(previous===null?{'If-None-Match':'*'}:{'If-Match':'"'+previous+'"'})}
}
