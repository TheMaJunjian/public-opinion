import {request} from 'node:http'

// Deliver the browser's real Host, Origin and body to an ephemeral service.
// Never forward a test to someone's already-running local organizer.
export async function isolatedHelper(route,server){
  const req=route.request(),url=new URL(req.url()),address=server.address()
  if(!address||url.origin!=='http://127.0.0.1:18947')return route.abort()
  const headers=await req.allHeaders()
  const options={host:'127.0.0.1',port:address.port,path:url.pathname,method:req.method(),
    headers:{Host:url.host,Origin:headers.origin??'', 'Content-Type':headers['content-type']??'application/json'}}
  const result=await new Promise((resolve,reject)=>{
    const conn=request(options,res=>{
      const chunks=[]
      res.on('data',data=>chunks.push(data))
      res.on('end',()=>{
        const headers={}
        for(const [key,value] of Object.entries(res.headers))if(key.startsWith('access-control-')||key==='content-type')headers[key]=value
        resolve({status:res.statusCode,headers,body:Buffer.concat(chunks)})
      })
    })
    conn.on('error',reject);conn.end(req.postDataBuffer()??undefined)
  })
  return route.fulfill(result)
}
