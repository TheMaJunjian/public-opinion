import { translate } from '../i18n/messages';
/** Window capture has pixels only. Names are transient alignment hints, never
 * stable participant identities, commands, votes or native message keys. */
export type OpticalRow = {
  text:string; score:number; x:number; y:number; right:number; height:number;
  /** For clearly separated colored prefixes, OCR ran on the body only. This
   * short-lived layout hint is for duplicate suppression, never for voting. */
  prefixHint?:string;
};
export type OpticalReader = {
  recognize:(bitmap:ImageBitmap,format:WindowFormat)=>Promise<OpticalRow[]>;
  close:()=>void;
};
type ReaderFactory = ()=>OpticalReader;
let factory:ReaderFactory|undefined;
export function registerWindowCommentReader(create?:ReaderFactory) { factory=create; }
export function windowCommentReader() {return factory;}
export type WindowFormat='auto'|'named'|'plain';
export type WindowComment = { text:string; name:string };
export type Crop = {x:number;y:number;w:number;h:number};

export const fullWindow:Crop={x:0,y:0,w:1,h:1};
export function captureRect(area:Crop,width:number,height:number) {
  const inBounds=(value:number,max:number)=>Math.min(Math.max(0,value),max);
  const x=inBounds(Math.ceil(area.x*width),width);
  const y=inBounds(Math.ceil(area.y*height),height);
  const w=inBounds(Math.floor((area.x+area.w)*width)-x,width-x);
  const h=inBounds(Math.floor((area.y+area.h)*height)-y,height-y);
  if (!(w>=72 && h>=18)) throw new Error(translate('选区太小，请框出包含完整弹幕的区域。'));
  return {x,y,w,h};
}

const controls=/^(?:评论|弹幕|互动消息|消息窗口|全部消息|直播消息|消息设置|在线观众|公屏|发送|发言|说点什么|说两句|说点儿什么|输入(?:文字|内容|消息)|清屏|直播助手|直播数据|暂无(?:评论|消息|弹幕)|欢迎来到直播间|切换到新消息|回到(?:底部|最新)|[0-9]+条新消息)[…。.！! ]*$/;
const eventText=/^(?:进入(?:了)?(?:直播间|房间|直播|聊天室)|来了|离开(?:了)?(?:直播间|房间)|(?:点赞|赞|关注|分享)(?:了)?(?:主播|直播间|本场直播|直播|你)(?:[xX×*]?\d+次?)?|点了赞|加入(?:了)?(?:主播的?)?粉丝团|送出(?:了)?.+|送给(?:了)?主播.+|成为(?:了)?粉丝|撤回(?:了)?一条消息)[!！。~ ]*$/;
const statusLine=/(?:进入了?直播间|离开了?直播间|关注了主播|赞了直播间|点赞了直播间|分享了直播间|加入了粉丝团|送出了?.{1,20}[xX×*]\s*\d+|撤回了一条消息)[!！。~ ]*$/;
const uiName=/^(?:系统(?:提示|消息)?|平台(?:提示|消息)?|官方(?:提示|消息)?|直播(?:助手|小助手|伴侣|公告|提醒|通知)|抖音(?:直播)?(?:助手|小助手|提醒|通知)|房间公告|通知|公告|温馨提示|提示|礼物|互动数据|在线人数|在线观众|观众人数|观看人数|点赞数|关注人数|新增粉丝|热度|当前在线|粉丝团|直播时长|评论数)$/;
const clean=(text:string)=>text.replace(/[\p{Cc}\p{Cf}]/gu,'').replace(/\s+/g,' ').trim();

export function readWindowRows(rows:readonly OpticalRow[], format:WindowFormat) {
  const comments:WindowComment[]=[];
  let previous:OpticalRow|undefined;
  let open:WindowComment|undefined;
  for(const row of rows) {
    const colored=format==='auto'&&!!row.prefixHint;
    const line=colored?clean(row.text).replace(/^[:：]\s*/,''):
      clean(row.text).replace(/^(?:\[?\d{1,2}[:：]\d{2}(?:[:：]\d{2})?\]?\s+)/,'');
    if(!line||row.score<.63||controls.test(line)||statusLine.test(line)||eventText.test(line)){
      previous=undefined;open=undefined;continue;
    }
    const named=colored?null:/^([^:：]{1,48})[:：]\s*(.*)$/u.exec(line);
    if(named && (uiName.test(named[1].trim())||/提示$/.test(named[1].trim()))){
      previous=undefined;open=undefined;continue;
    }
    if(format!=='plain'&&!colored&&!named) {
      // A loose text fragment might be a system message. Only join a physical
      // wrap directly below a row which reached the right-hand edge.
      if(previous && open && previous.right>.84 && row.y>previous.y &&
        row.y-previous.y<=1.85*Math.max(row.height,previous.height) && row.x<.25 && open.text.length+line.length<=1024){
        open.text+=line;previous=row;
      } else {previous=undefined;open=undefined;}
      continue;
    }
    const name=colored?'color/'+row.prefixHint:format!=='plain'&&named?named[1].trim():'';
    const body=format!=='plain'&&named?named[2].trim():line;
    if(!body||body.length>1024 || controls.test(body)||eventText.test(body)||!/[^\s\p{P}]/u.test(body)){
      previous=undefined;open=undefined;continue;
    }
    open={text:body,name};comments.push(open);previous=row;
  }
  return comments;
}

const canonical=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[\s,，.。!！?？、;；…~～]/gu,'');
/** Compare visible occurrences rather than using a global set of text. This
 * preserves simultaneous identical comments from different rows, and avoids
 * treating a short OCR dropout as a second chat message. */
export class WindowCommentTracker {
  private seen=new Map<string,number>();
  scan(rows:readonly WindowComment[],time:number,capacity:number,baseline=false) {
    const counts=new Map<string, number>();
    const fresh:string[]=[];
    let full=false;
    const visible=new Set<string>();
    for(const row of rows) {
      const key=JSON.stringify([canonical(row.name),canonical(row.text)]);
      const count=counts.get(key)??0;
      counts.set(key,count+1);
      const id=key+'#'+count;
      visible.add(id);
      const last=this.seen.get(id);
      if(last===undefined || (!this.lastVisible.has(id)&&time-last>8500)){
        if(!baseline && fresh.length>=capacity){full=true;continue;}
        if(!baseline)fresh.push(row.text);
      }
      this.seen.set(id,time);
    }
    this.lastVisible=visible;
    for(const [key,t] of this.seen) if(!visible.has(key)&&time-t>8500)this.seen.delete(key);
    return {fresh,full};
  }
  private lastVisible=new Set<string>();
}
