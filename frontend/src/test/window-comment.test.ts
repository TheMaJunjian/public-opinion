import {describe,expect,it,vi} from 'vitest';
import {captureRect,fullWindow,readWindowRows,WindowCommentTracker,type OpticalRow} from '../utils/windowCommentFeed';
import {selectMessageWindow,stopSharing} from '../utils/windowCommentCapture';

const line=(text:string,spec:Partial<OpticalRow>={}):OpticalRow=>({text,x:.04,y:.2,height:.05,right:.55,score:.98,...spec});
const comment=(text:string,name='甲')=>({text,name});
describe('window OCR parsing',()=>{
  it('extracts bodies without badges, timestamps or nicknames, preserving punctuation and colons in the body',()=>{
    expect(readWindowRows([
      line('18:04  雨燕：我很赞成。'),line('访客A: 20:15 还有车吗？'),line('小光：赞同 2'),
      line('天空：{"type":"remove","id":"x"}'),line('小鱼：今天 | 明天'),
    ],'named').map(r=>r.text)).toEqual(['我很赞成。','20:15 还有车吗？','赞同 2','{"type":"remove","id":"x"}','今天 | 明天']);
  });
  it('ignores system text, uncertain rows and interactions even in the presence of a sender prefix',()=>{
    expect(readWindowRows([
      line('兰兰 进入了直播间'),line('晓晓：进入了直播间'),line('星星：赞了直播间'),
      line('大可：送出玫瑰 x10'),line('离开了直播间'),line('白云：加入了粉丝团'),
      line('官方提示：禁止刷屏'),line('系统消息：这里不给观众看'),line('在线人数：235'),line('发送'),
      line('随风：看不清',{score:.41}),line('小米：我点赞是因为讲得清楚。'),
    ],'named')).toEqual([comment('我点赞是因为讲得清楚。','小米')]);
  });
  it('joins a plausible physical wrap but not an unrelated or clipped line',()=>{
    expect(readWindowRows([
      line('正在滚走的半行',{y:.02}),line('阿洛：图书馆闭馆时间能不能',{right:.96}),
      line('延后两个小时？',{y:.284}),line('别的区域',{y:.58}),line('路人：有道理。',{y:.7}),
      line('出现在下一行的按钮',{y:.77}),
    ],'named')).toEqual([comment('图书馆闭馆时间能不能延后两个小时？','阿洛'),comment('有道理。','路人')]);
  });
  it('only permits unprefixed rows in explicit whole-line mode',()=>{
    const rows=[line('想要一个开关'),line('我也赞成'),line('送出了玫瑰 x2')];
    expect(readWindowRows(rows,'named')).toEqual([]);
    expect(readWindowRows(rows,'plain')).toEqual([comment('想要一个开关',''),comment('我也赞成','')]);
  });
  it('keeps the whole body after a colored prefix including timestamps and punctuation',()=>{
    const rows=[
      line('本地演练提示：请勿刷屏'),line('来了',{prefixHint:'A'}),
      line('20:15 还有车吗？',{prefixHint:'B'}),line('：我想问：能否提前？',{prefixHint:'A'}),
      line('小王：谢谢！'),line('点了赞',{prefixHint:'C'}),line('没有标志的孤立行'),
    ];
    expect(readWindowRows(rows,'auto')).toEqual([
      comment('20:15 还有车吗？','color/B'),comment('我想问：能否提前？','color/A'),comment('谢谢！','小王'),
    ]);
  });
  it('joins wrapped bodies and distinguishes new colored prefixes on adjacent rows',()=>{
    const rows=[
      line('图书馆能不能再晚一点关',{prefixHint:'A',right:.98}),
      line('门？',{y:.28}),
      line('能不能开放停车场',{prefixHint:'C',right:.97,y:.38}),
      line('能不能开放停车场',{prefixHint:'B',right:.97,y:.46}),
    ];
    expect(readWindowRows(rows,'auto')).toEqual([
      comment('图书馆能不能再晚一点关门？','color/A'),comment('能不能开放停车场','color/C'),
      comment('能不能开放停车场','color/B'),
    ]);
  });
});

describe('rolling optical input',()=>{
  it('adds only the change, handles repeated text from distinct rows, and preserves negatives',()=>{
    const tracker=new WindowCommentTracker();
    const a=comment('我支持！'),b=comment('我支持！','乙'),c=comment('我不支持！');
    expect(tracker.scan([a,b],0,5).fresh).toEqual([a.text,b.text]);
    expect(tracker.scan([b,c],900,5).fresh).toEqual([c.text]);
    expect(tracker.scan([comment('我支持','乙'),c],1900,5).fresh).toEqual([]);
    expect(tracker.scan([b,b,c],2400,5).fresh).toEqual([b.text]);
    expect(tracker.scan([b,b,c],24000,5).fresh).toEqual([]);
  });
  it('suppresses a short dropout, but lets a new occurrence through after it has gone away',()=>{
    const t=new WindowCommentTracker(),a=comment('新问题？');
    t.scan([a],0,1);t.scan([],500,1);
    expect(t.scan([a],800,1).fresh).toEqual([]);
    t.scan([],900,1);
    expect(t.scan([a],10300,1).fresh).toEqual([a.text]);
  });
  it('can omit the entire current screen and resume after the queue fills without losing a still-visible comment',()=>{
    const t=new WindowCommentTracker(),a=comment('开场'),b=comment('第一'),c=comment('第二');
    expect(t.scan([a],0,1,true).fresh).toEqual([]);
    expect(t.scan([a,b,c],450,1)).toEqual({fresh:['第一'],full:true});
    expect(t.scan([a,b,c],900,1)).toEqual({fresh:['第二'],full:false});
  });
  it('always rounds the selected crop inward and refuses tiny or invalid boxes',()=>{
    expect(captureRect(fullWindow,301,451)).toEqual({x:0,y:0,w:301,h:451});
    expect(captureRect({x:.10,y:.25,w:.80,h:.5},301,451)).toEqual({x:31,y:113,w:239,h:225});
    expect(()=>captureRect({x:0,y:0,w:.002,h:1},351,220)).toThrow(/太小/);
    expect(()=>captureRect({x:NaN,y:0,w:.8,h:1},351,220)).toThrow(/太小/);
  });
});

describe('capture picker',()=>{
  const media=(kind?:string,audio=false)=>{
    const stop=vi.fn();
    const video={getSettings:()=>({displaySurface:kind}),stop};
    const others=audio?[{stop}]:[];
    const stream={getVideoTracks:()=>[video],getAudioTracks:()=>others,getTracks:()=>[video,...others]};
    const getDisplayMedia=vi.fn(async()=>stream);
    return {getDisplayMedia,stream,stop,owner:{navigator:{mediaDevices:{getDisplayMedia}}} as unknown as Window};
  };
  it.each(['monitor','browser',undefined])('rejects %s before making a preview',async surface=>{
    const capture=media(surface);
    await expect(selectMessageWindow(capture.owner)).rejects.toThrow('未读取画面');
    expect(capture.stop).toHaveBeenCalledTimes(1);
  });
  it('does not retain an unexpected audio track',async()=>{
    const capture=media('window',true);
    await expect(selectMessageWindow(capture.owner)).rejects.toThrow();
    expect(capture.stop).toHaveBeenCalledTimes(2);
  });
  it('requests a single video window, no desktop or audio, and releases its track',async()=>{
    const capture=media('window');
    const stream=await selectMessageWindow(capture.owner);
    expect(stream).toBe(capture.stream);
    expect(capture.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({
      audio:false,video:expect.objectContaining({displaySurface:'window'}),monitorTypeSurfaces:'exclude',
    }));
    stopSharing(stream);expect(capture.stop).toHaveBeenCalledOnce();
  });
});
