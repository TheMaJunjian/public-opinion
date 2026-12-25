import {ort, model, vocabulary} from './runtime.mjs'
// Local recognition of horizontal Chinese text on a supplied bitmap.
// This worker cannot select a capture source or access a user account.
let ocrModels;
function pixels(source,w,h,rect,contentWidth=w){
 const canvas=new OffscreenCanvas(contentWidth,h);
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 ctx.fillStyle='white';ctx.fillRect(0,0,contentWidth,h);
 ctx.drawImage(source,...rect,0,0,contentWidth,h);
 const bytes=ctx.getImageData(0,0,contentWidth,h).data;
 const dst=new Float32Array(3*w*h);
 for(let r=0;r<h;r++)for(let x=0;x<contentWidth;x++){
   const src=(r*contentWidth+x)*4,at=r*w+x;
   dst[at]=bytes[src+2]/127.5-1;
   dst[at+w*h]=bytes[src+1]/127.5-1;
   dst[at+2*w*h]=bytes[src]/127.5-1;
 }
 return new ort.Tensor('float32',dst,[1,3,h,w]);
}
function rects(values,w,h,max){
 const seen=new Uint8Array(w*h),queue=new Int32Array(w*h),list=[];
 const push=(p,n)=>{if(!seen[p]&&values[p]>.31){seen[p]=1;queue[n++]=p}return n};
 for(let i=0;i<values.length;i++){
   if(seen[i]||values[i]<=.31)continue;
   let start=0,end=push(i,0),x0=w,y0=h,x1=0,y1=0,sum=0;
   while(start<end){
     const p=queue[start++],x=p%w,y=Math.floor(p/w);
     x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y0,y);y1=Math.max(y,y1);sum+=values[p];
     if(x>0)end=push(p-1,end);
     if(y>0)end=push(p-w,end);
     if(x<w-1)end=push(p+1,end);
     if(y<h-1)end=push(p+w,end);
   }
   const width=x1-x0+1,height=y1-y0+1;
   if(end<16||height<3||width<4||sum/end<.51||width<height*.62||width>height*50)continue;
   const extra=width*height*.75/(width+height);
   const l=Math.max(0,x0-extra),t=Math.max(0,y0-extra);
   list.push({x:x0,mid:(y1+y0)/2,height,rect:[l,t,Math.min(w,x1+1+extra)-l,Math.min(h,y1+1+extra)-t]});
   if(list.length>max)throw Error('行数过多，请分成较小的文字图片。');
 }
 const rows=[];
 for(const box of list.sort((a,b)=>a.mid-b.mid)){
   const row=rows.at(-1);
   if(row&&Math.abs(row[0].mid-box.mid)<Math.min(box.height,row[0].height)*.65)row.push(box);
   else rows.push([box]);
 }
 return rows.map(row=>row.sort((a,b)=>a.x-b.x));
}
async function predict(s,x){const out=await s.run({[s.inputNames[0]]:x});return out[s.outputNames[0]]}
async function ocr(data){
 const pic=data.pic;
 try{
   if(!ocrModels){
     const load=bytes=>ort.InferenceSession.create(bytes,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
     const det=await load(data.det),rec=await load(data.rec);
     const labels=['',...data.keys.trimEnd().split(/\r?\n/),' '];
     if(labels.length!==6625)throw Error('字表与模型不匹配。');
     ocrModels={det,rec,labels};
   }
   const {det,rec,labels}=ocrModels;
   const max=Math.max(pic.width,pic.height),factor=data.geometry?Math.min(1.65,1184/max):Math.min(2,1344/max);
   const w=Math.max(32,32*Math.round(pic.width*factor/32)),h=Math.max(32,32*Math.round(pic.height*factor/32));
   const fast=data.geometry&&textBands(pic,data.format);
   const rows=fast||rects((await predict(det,pixels(pic,w,h,[0,0,pic.width,pic.height]))).data,w,h,180);
   const dw=fast?pic.width:w,dh=fast?pic.height:h;
   const lines=[],next=new Map();
   for(const row of rows){
     const fragments=[],scores=[];
     for(const box of row){
       const [x,y,rw,rh]=box.rect;
       const crop=[x*pic.width/dw,y*pic.height/dh,rw*pic.width/dw,rh*pic.height/dh];
       const hit=box.key&&cachedLine(box.key);
       if(hit){fragments.push(hit.text);scores.push(hit.score);next.set(box.key,hit);continue;}
       const cw=Math.max(12,Math.min(1500,Math.ceil(48*crop[2]/crop[3])));
       const pred=await predict(rec,pixels(pic,Math.max(320,cw),48,crop,cw));
       let text='',sum=0,n=0,last=-1;
       const width=pred.dims.at(-1),array=pred.data;
       for(let i=0;i<array.length;i+=width){
         let chosen=0;
         for(let j=1;j<width;j++)if(array[i+j]>array[i+chosen])chosen=j;
         if(chosen!==0&&last!==chosen){text+=labels[chosen]||'';sum+=array[i+chosen];n++}
         last=chosen;
       }
       if(text.trim()&&sum/n>=.52){
         fragments.push(text.trim());scores.push(sum/n);
         if(box.key)next.set(box.key,{text:text.trim(),score:sum/n});
       }
     }
     if(fragments.length){
       const text=fragments.join(' ');
       if(!data.geometry)lines.push(text);
       else lines.push({text,score:Math.min(...scores),prefixHint:row[0].prefixHint,x:row[0].x/dw,y:row[0].mid/dh,
         height:Math.max(...row.map(box=>box.height))/dh,right:Math.max(...row.map(box=>box.rect[0]+box.rect[2]))/dw});
     }
   }
   if(data.geometry)rememberLines(next);
   return lines;
 } finally {pic.close()}
}

// For plain solid chat panels, locate horizontal text bands by contrast.
// Keep the detector as a fallback for avatars, gradients or mixed layouts.
// The map is discarded with the worker and contains no saved pixel data.
// A one-line scroll with an odd pixel height alternates chroma sampling.
// Keep exact pixel keys from at most three consecutive reads so both
// alignments can be reused. Never approximate between two different words.
const previousLines=[];
function cachedLine(key){
  for(const sample of previousLines){
    if(performance.now()-sample.time>6000)break;
    const hit=sample.rows.get(key);
    if(hit)return hit;
  }
}
function rememberLines(rows){
  previousLines.unshift({time:performance.now(),rows});
  if(previousLines.length>3)previousLines.pop();
}
// Try only where the same flat background covers the message panel. Look
// for saturated label ink followed by a run of neutral text. On a clean
// split, only the body is passed to the recognizer, even without a colon.
function splitInk(data,w,start,end,left,right,red,green,blue){
  // Windows ClearType creates colorful fringe pixels even on white glyphs.
  // Sum over runs separated by empty columns before classifying a label.
  const ch=end-start+1,runs=[],cols=[{r:0,g:0,b:0,w:0}];
  let signature=5381;
  for(let x=left;x<=right;x++){
    let r=0,g=0,b=0,pixels=0;
    for(let y=start;y<=end;y++){
      const i=4*(y*w+x),dr=data[i]-red,dg=data[i+1]-green,db=data[i+2]-blue;
      if(Math.abs(dr)+Math.abs(dg)+Math.abs(db)<105)continue;
      r+=dr;g+=dg;b+=db;pixels++;
    }
    signature=(Math.imul(signature,33)^pixels)>>>0;
    const last=cols.at(-1);
    cols.push({r:r+last.r,g:g+last.g,b:b+last.b,w:last.w+Math.max(Math.abs(r),Math.abs(g),Math.abs(b)),signature});
    if(!pixels)continue;
    let run=runs.at(-1);
    if(!run||x-run.end>2){
      run={start:x,r:0,g:0,b:0,end:x,pixels:0};runs.push(run);
    }
    run.r+=r;run.g+=g;run.b+=b;run.end=x;run.pixels+=pixels;run.signature=signature;
  }
  let tint=0,gray=0,gold=0,cut;
  for(const run of runs){
    const {r,g,b,pixels}=run,hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    const peak=Math.max(Math.abs(hi),Math.abs(lo),1);
    const colored=(hi-lo)/peak>.205;
    if((r-b)/peak>.29&&(g-b)/peak>.15)gold+=pixels;
    if(colored){
      tint+=pixels;
      if(gray<=tint*.48)cut=run;
    }else if(pixels>=ch*.48){
      if(cut&&cut.end-left>=ch*.65&&tint>ch*.95&&gray<tint*.6&&right-run.start>=ch*.42)
        return {body:run.start,edge:cut.end+1,hint:String(cut.signature)};
      gray+=pixels;
    }
  }
  if(gold>ch && gold>.72*(tint+gray))return {notice:true};
  // Tight layouts may have no clear space between the last name glyph and
  // the first character. Require a consistently colored prefix followed by
  // neutral ink, and choose the strongest color transition on this row.
  const chroma=(l,r)=>{
    const a=cols[l],b=cols[r],weight=b.w-a.w;
    const red=b.r-a.r,green=b.g-a.g,blue=b.b-a.b;
    const span=Math.max(red,green,blue)-Math.min(red,green,blue);
    return {ratio:span/Math.max(weight,1),energy:span*span/Math.max(weight,1)};
  };
  let edge=0,best=0;
  const local=Math.ceil(ch*.8),endCol=cols.length-1;
  for(let k=Math.ceil(ch*.9);k<=endCol-local;k++){
    const startInk=chroma(0,k);
    if(startInk.energy<=best||startInk.ratio<.225)continue;
    if(chroma(k-local,k).ratio<.215||chroma(k,k+local).ratio>.155||chroma(k,endCol).ratio>.125)continue;
    edge=k;best=startInk.energy;
  }
  if(edge)return {body:left+edge,edge:left+edge,hint:String(cols[edge].signature)};
}
function textBands(pic,format){
  const w=pic.width,h=pic.height;
  if(w<96||h<20||w>1400||h>1650||w*h>1250000)return;
  const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(pic,0,0);
  const data=ctx.getImageData(0,0,w,h).data;
  const colors=new Uint32Array(4096);
  let best=0,bg=0;
  for(let i=0;i<data.length;i+=12) {
    const code=(data[i]>>4)*256+(data[i+1]>>4)*16+(data[i+2]>>4);
    if(++colors[code]>best){best=colors[code];bg=code;}
  }
  if(best<.65*w*h/3)return;
  const red=(bg>>8)*16+8,green=(bg>>4&15)*16+8,blue=(bg&15)*16+8;
  const bands=[];
  for(let y=0;y<h;y++){
    let left=w,right=-1,n=0;
    for(let x=0,i=y*w*4;x<w;x++,i+=4){
      if(Math.abs(data[i]-red)+Math.abs(data[i+1]-green)+Math.abs(data[i+2]-blue)<105)continue;
      left=Math.min(left,x);right=x;n++;
    }
    if(n<3||n>w*.90)continue;
    const prev=bands.at(-1);
    if(prev&&y-prev.end<=3){
      prev.end=y;prev.left=Math.min(prev.left,left);prev.right=Math.max(prev.right,right);
    }else bands.push({start:y,end:y,left,right});
  }
  if(!bands.length||bands.length>55)return;
  const rows=[];
  for(const [index,{start,end,left,right}] of bands.entries()){
    const bh=end-start+1,bw=right-left+1;
    if(bh<4&&bw>w*.78)continue;
    if(bh<7&&((index===0&&start<3)||(index===bands.length-1&&end>=h-3)))continue;
    if(bh<7||bh>75||bw<bh*.38||bw>bh*42)return;
    const ink=format==='auto'?splitInk(data,w,start,end,left,right,red,green,blue):undefined;
    if(ink?.notice)continue;
    const extra=bh*.27;
    const x=Math.max(ink?.edge??0,(ink?.body??left)-extra),y=Math.max(0,start-extra);
    const rect=[x,y,Math.min(w,right+1+extra)-x,Math.min(h,end+1+extra)-y];
    // Hash every cropped glyph pixel, including colour and punctuation.
    // Sliding a row does not change its lookup key. Never cache partial rows.
    let key='';
    if(start>=extra&&end+extra<h){
      let a=2166136261,b=17;
      for(let py=start;py<=end;py++){
        for(let px=left,i=4*(py*w+left);px<=right;px++,i+=4){
          const v=data[i]*65536+data[i+1]*256+data[i+2];
          a=Math.imul(a^v,16777619);
          b=(Math.imul(b,33)^v)>>>0;
        }
      }
      key=[format,bw,bh,left,right,a,b].join('/');
    }
    if(index&&start-bands[index-1].end<bh*.32)return;
    rows.push([{rect,x:left,mid:(start+end)/2,height:bh,key,prefixHint:ink?.hint}]);
  }
  return rows;
}
// This worker receives only cropped pixels, never the entire MediaStream.
// It has its own runtime so OCR does not initialize the discussion model.
self.onmessage=async ({data:{id,pic,format}})=>{
  try{
    const files=ocrModels?{}:{
      det:await model('ch_PP-OCRv4_det_infer.onnx'),
      rec:await model('ch_PP-OCRv4_rec_infer.onnx'),
      keys:await vocabulary('ppocr_keys_v1.txt')
    }
    self.postMessage({id,rows:await ocr({pic,format,geometry:true,...files})})
  }catch(e){
    pic.close()
    self.postMessage({id,error:String(e?.message||e).slice(0,250)})
  }
}
