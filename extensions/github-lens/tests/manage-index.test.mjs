import test from 'node:test'
import assert from 'node:assert/strict'
import {manageIndex,originalPage} from '../helper/manage-index.mjs'
import {pageKey} from '../helper/graph.mjs'

const page='https://github.com/Example/Repo/issues/55'
const channel={scope:'github.com/example/repo',origin:'https://catalog.example.org'}
const writer={token:'t'.repeat(64),channel}
const tag='"'+'d'.repeat(64)+'"'
const found=()=>new Response(null,{headers:{ETag:'W/'+tag}})

test('index withdrawal requires an exact decision, bound directory and existing revision',async()=>{
  const calls=[]
  const head=async(url,options)=>{
    assert.equal(url,channel.origin+'/v1/'+await pageKey(page)+'.json')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers,undefined)
    calls.push(options.method)
    return found()
  }
  assert.match(await manageIndex(writer,page+'?ref=abc#issue-122',async()=>'',head),/保留/)
  await assert.rejects(manageIndex(writer,'https://github.com/other/r/issues/1',async()=>'DELETE',head),/权限/)
  assert.throws(()=>originalPage('https://example.com/github.com/x/r/issues/1'))
  assert.throws(()=>originalPage('https://github.com/x/../issues/1'))
  assert.equal(originalPage('https://news.ycombinator.com/item?id=12#13').url,'https://news.ycombinator.com/item?id=12')
  assert.deepEqual(calls,['HEAD'])
  await assert.rejects(manageIndex(writer,page,async()=>'DELETE',async(_url,o)=>{
    if(o.method==='HEAD')return found()
    assert.equal(o.method,'DELETE')
    assert.equal(o.headers['If-Match'],tag)
    return new Response(null,{status:412})
  }),/版本已变化/)
})
test('only a post-delete 404 confirms withdrawal',async()=>{
  const requests=[]
  const msg=await manageIndex(writer,page,async()=>'DELETE',async(_url,o)=>{
    requests.push(o.method)
    if(o.method==='DELETE'){
      assert.equal(o.headers['If-Match'],tag)
      assert.equal(o.headers.Authorization,'Bearer '+writer.token)
      return new Response(null,{status:204})
    }
    return requests.length===1?found():new Response(null,{status:404})
  })
  assert.deepEqual(requests,['HEAD','DELETE','HEAD'])
  assert.match(msg,/确认撤下/)
})
