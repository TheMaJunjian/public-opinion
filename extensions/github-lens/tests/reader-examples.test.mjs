import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {writeReaderExamples} from '../helper/reader-examples.mjs'
import {validRows,maxBytes} from '../helper/graph.mjs'

test('the public GitHub reader ships hash/number recipes without full messages, HN or the model service',()=>{
  const dest=mkdtempSync(join(tmpdir(),'gonglun-public-reader-'))
  try{
    const topics=JSON.parse(readFileSync(new URL('../src/guides.json',import.meta.url),'utf8'))
    const allowed=topics.filter(t=>new URL(t.url).hostname==='github.com').map(t=>t.key+'.json').sort()
    assert.ok(allowed.length>=9)
    assert.equal(writeReaderExamples(fileURLToPath(new URL('../static/',import.meta.url)),dest),allowed.length)
    assert.deepEqual(readdirSync(dest),['guides'])
    assert.deepEqual(readdirSync(join(dest,'guides')).sort(),allowed)
    for(const name of allowed){
      const raw=readFileSync(join(dest,'guides',name))
      assert.ok(raw.length<=maxBytes)
      assert.ok(validRows(JSON.parse(raw.toString())))
    }
  }finally{rmSync(dest,{recursive:true,force:true})}
})
