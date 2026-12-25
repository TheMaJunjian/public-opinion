import {covers,validChannel} from '../helper/graph.mjs'

// Bind the opt-in to the destination, the complete scope and this notice.
// An update to another endpoint never inherits the old authorization.
export const notice='gonglun-shared-reading-1'
export const consentFor=c=>validChannel(c)?[notice,c.scope,c.origin].join('|'):''
export const sharingFor=c=>validChannel(c)?'gonglun-write-1|'+consentFor(c):''
export const approved=(c,value)=>validChannel(c)&&value===consentFor(c)
export const covered=(c,page)=>covers(c,page.scope)
export function invitation(c,flag,auto){
  return {auto,provider:c,enabled:approved(c,flag)}
}
