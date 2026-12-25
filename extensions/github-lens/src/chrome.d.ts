interface LensAction {op:'open'|'read'|'close'|'locate'|'expand'|'halt'|'verify'|'discover'|'refresh'; expand?:boolean; automatic?:boolean; fresh?:boolean;  key?:string; anchor?:string; excerpt?:string; section?:number; whole?:boolean; carryLookup?:boolean; supplement?:import('./capture').ExtraPost[]}
declare const chrome:{
  tabs:{get(id:number):Promise<{url?:string}>}
  scripting:{
    executeScript<Args extends unknown[],Result>(request:{
      target:{tabId:number};func:(...args:Args)=>Result;args:Args
    }):Promise<Array<{result:Result}>>
  }
  storage:{local:{
    set:(states:{auto?:boolean;indexConsent?:string;shareConsent?:string})=>Promise<void>
    get:(name:string)=>Promise<Record<string,unknown>>
  };onChanged:{
    addListener:(handler:(changes:Record<string,{newValue?:unknown}>,area:string)=>void)=>void
    removeListener:(handler:(changes:Record<string,{newValue?:unknown}>,area:string)=>void)=>void
  }}
  runtime:{
    id:string
    getURL:(file:string)=>string
    sendMessage:(m:LensAction)=>Promise<unknown>
    onMessage:{addListener(fn:(m:LensAction,sender:{id:string},reply:(r:unknown)=>void)=>void):void}
  }
}
