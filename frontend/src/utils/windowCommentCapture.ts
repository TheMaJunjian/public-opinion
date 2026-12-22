import { translate } from '../i18n/messages';
import { captureRect, readWindowRows, WindowCommentTracker, type Crop, type OpticalReader, type WindowFormat } from './windowCommentFeed';

export function stopSharing(stream?:MediaStream) {stream?.getTracks().forEach(t=>t.stop());}

// This call must originate from a user gesture in the window that owns the UI.
// Options merely guide the chooser. Reject the wrong surface before displaying
// or processing pixels, even if the browser ignored those hints.
export async function selectMessageWindow(owner:Window) {
  const devices=owner.navigator.mediaDevices;
  if(!devices?.getDisplayMedia)throw new Error(translate('无法打开窗口选择器，请改用桌面 Chrome 或 Edge。'));
  const hints={
    audio:false,
    video:{displaySurface:'window',frameRate:{ideal:8,max:10},cursor:'never'},
    monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude',
  };
  const stream=await devices.getDisplayMedia(hints);
  const tracks=stream.getVideoTracks();
  if(tracks.length!==1 || tracks[0].getSettings().displaySurface!=='window' || stream.getAudioTracks().length){
    stopSharing(stream);
    throw new Error(translate('未读取画面。请在浏览器的「窗口」页选择单独的消息窗口。'));
  }
  return stream;
}

type FormatOptions = {
  area:Crop;
  format:WindowFormat;
  width:number;
  height:number;
};
type Subscription=FormatOptions & {
  skipFirst:boolean;
  room:()=>number;
  receive:(texts:string[])=>void;
  report:(notice:string)=>void;
  error:(message:string)=>void;
};

// All state except accepted candidate strings belongs to this short-lived
// session. There is no frame archive, clipboard access or network transport.
export class WindowCapture {
  private reader?:OpticalReader;
  private tracker=new WindowCommentTracker();
  private generation=0;
  private timer?:number;
  private last?:Uint8ClampedArray;
  private probe:HTMLCanvasElement;
  private nextScan=false;
  private closed=false;
  private pending:{at:number;image:ImageBitmap}[]=[];
  private discardPending(){
    for(const {image} of this.pending)image.close();
    this.pending=[];
  }
  private track:MediaStreamTrack;
  private end:()=>void;
  constructor(private owner:Window, private stream:MediaStream, private video:HTMLVideoElement,
    private createReader:()=>OpticalReader, onEnded:()=>void) {
    this.probe=owner.document.createElement('canvas');
    this.probe.width=150;this.probe.height=100;
    this.track=stream.getVideoTracks()[0];
    this.end=onEnded;
    this.track.addEventListener('ended',onEnded);
    this.stream.addEventListener('inactive',onEnded);
    this.video.muted=true;this.video.playsInline=true;
    this.video.srcObject=stream;
  }

  async ready(){
    await this.video.play();
    if(this.closed||this.track.readyState!=='live') throw new Error(translate('窗口共享已结束。'));
    if(!this.video.videoWidth||!this.video.videoHeight) throw new Error(translate('窗口没有画面，请保持窗口展开后重试。'));
    return {width:this.video.videoWidth,height:this.video.videoHeight};
  }

  pause(){
    this.generation++;
    if(this.timer!==undefined)this.owner.clearTimeout(this.timer);
    this.timer=undefined;this.last=undefined;this.nextScan=false;
    this.discardPending();
    this.reader?.close();this.reader=undefined;
  }

  close(){
    if(this.closed)return;
    this.closed=true;
    this.pause();
    this.track.removeEventListener('ended',this.end);
    this.stream.removeEventListener('inactive',this.end);
    stopSharing(this.stream);
    this.video.pause();this.video.srcObject=null;
    this.probe.width=0;this.probe.height=0;
  }

  private current(id:number) {
    return !this.closed && !this.owner.closed && this.generation===id && this.track.readyState==='live';
  }
  private assertSource(settings:FormatOptions){
    if(this.track.getSettings().displaySurface!=='window')throw new Error(translate('共享对象改变，已停止读取。'));
    if(this.video.videoWidth!==settings.width||this.video.videoHeight!==settings.height)
      throw new Error(translate('窗口尺寸有变化，已停止读取。请重新选择窗口和范围。'));
  }
  private changed(rect:Crop){
    const ctx=this.probe.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw new Error(translate('无法提取选中区域。'));
    const w=this.probe.width,h=this.probe.height;
    ctx.drawImage(this.video,rect.x,rect.y,rect.w,rect.h,0,0,w,h);
    const pixels=ctx.getImageData(0,0,w,h).data;
    const last=this.last;
    if(last&&!this.nextScan){
      let changes=0;
      for(let i=0;i<pixels.length;i+=4){
        if(Math.abs(pixels[i]-last[i])+Math.abs(pixels[i+1]-last[i+1])+Math.abs(pixels[i+2]-last[i+2])>30 && ++changes>2)break;
      }
      if(changes<=2)return false;
    }
    this.last=pixels;this.nextScan=false;
    return true;
  }

  private async capture(settings:FormatOptions,id:number,force:boolean){
    this.assertSource(settings);
    const rect=captureRect(settings.area,settings.width,settings.height);
    if(!force && !this.changed(rect))return;
    const scale=Math.min(1,1550/Math.max(rect.w,rect.h));
    const bitmap=await createImageBitmap(this.video,rect.x,rect.y,rect.w,rect.h,scale===1?{}:{
      resizeWidth:Math.max(1,Math.round(rect.w*scale)),resizeHeight:Math.max(1,Math.round(rect.h*scale)),resizeQuality:'high',
    });
    if(!this.current(id)){bitmap.close();return;}
    try{this.assertSource(settings);}catch(error){bitmap.close();throw error;}
    return bitmap;
  }

  private async recognize(bitmap:ImageBitmap,settings:FormatOptions,id:number){
    try{this.reader??=this.createReader();}catch(error){bitmap.close();throw error;}
    const rows=await this.reader.recognize(bitmap,settings.format);
    if(!this.current(id))return;
    this.assertSource(settings);
    if(this.track.muted){this.nextScan=true;return;}
    return readWindowRows(rows,settings.format);
  }

  async preview(options:FormatOptions) {
    if(this.track.muted||this.video.readyState<2)throw new Error(translate('窗口暂无画面，请保持展开后重试。'));
    const id=this.generation;
    const bitmap=await this.capture(options,id,true);
    if(!bitmap)return [];
    const rows=await this.recognize(bitmap,options,id);
    return rows?.map(r=>r.text)??[];
  }

  follow(options:Subscription) {
    const id=++this.generation;
    this.last=undefined;
    let baseline=options.skipFirst,busy=false,dropped=false;
    const full=translate('待选区已满，腾出位置后继续。滚走的弹幕可能漏掉。');
    const fail=(err:unknown)=>{
      if(this.current(id))options.error(err instanceof Error?err.message:translate('读取中断，请重新选窗口。'));
    };
    // Do not stop sampling while OCR is busy. Keep a few cropped frames only,
    // never an entire session. The consumer processes them in chronological order.
    const drain=async()=>{
      if(busy||!this.current(id))return;
      busy=true;
      try {
        while(this.current(id)&&this.pending.length){
          if(options.room()<=0){this.nextScan=true;this.discardPending();options.report(full);return;}
          const frame=this.pending.shift()!;
          if(performance.now()-frame.at>1800 && this.pending.length){
            frame.image.close();dropped=true;continue;
          }
          const rows=await this.recognize(frame.image,options,id);
          if(!rows||!this.current(id))return;
          const delta=this.tracker.scan(rows,frame.at,options.room(),baseline);
          if(delta.fresh.length)options.receive(delta.fresh);
          if(delta.full){this.nextScan=true;options.report(full);}
          else if(!rows.length)options.report(translate('未读到弹幕，请检查选区或弹幕格式。'));
          else if(baseline)options.report(translate('已跳过首屏，等待新弹幕。'));
          else options.report(translate('窗口内识别到 {0} 条。',rows.length)+(dropped?translate('滚动较快，可能漏读。'):translate('已过滤重复内容。')));
          baseline=false;
        }
      }catch(err){fail(err);}
      finally{busy=false;}
    };
    const poll=async()=>{
      if(!this.current(id))return;
      let wait=125;
      try {
        if(this.track.muted||this.video.readyState<2){
          wait=500;this.discardPending();this.nextScan=true;
          options.report(translate('当前没有可用画面，检查窗口是否被最小化。'));return;
        }
        if(options.room()<=0){
          wait=500;this.discardPending();this.nextScan=true;
          options.report(full);return;
        }
        const at=performance.now();
        const image=await this.capture(options,id,false);
        if(!image)return;
        if(!this.current(id)){image.close();return;}
        this.pending.push({at,image});
        if(this.pending.length>4){
          // Preserve both endpoints. Drop the least separated interior sample.
          let remove=1;
          for(let i=2;i<this.pending.length-1;i++){
            const gap=this.pending[i+1].at-this.pending[i-1].at;
            if(gap<this.pending[remove+1].at-this.pending[remove-1].at)remove=i;
          }
          this.pending.splice(remove,1)[0].image.close();
          dropped=true;
        }
        void drain();
      }catch(err){fail(err);}
      finally{if(this.current(id))this.timer=this.owner.setTimeout(()=>void poll(),wait);}
    };
    void poll();
  }
}
