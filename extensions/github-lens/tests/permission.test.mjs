import test from 'node:test'
import assert from 'node:assert/strict'
import {approved,consentFor,invitation} from '../src/consent.mjs'
const source={origin:'https://directory.example.org',scope:'github.com/example/repo'}
test('no inherited sharing approval when the operator, notice, or disclosure scope changes',()=>{
  const saved=consentFor(source)
  assert(approved(source,saved))
  assert(!approved({...source,scope:'public'},saved))
  assert(!approved({...source,origin:'https://next.example.org'},saved))
  for(const val of [undefined,null,true,'',{},saved.replace('reading-1','reading-0')]){
    assert(!approved(source,val))
    assert.equal(invitation(source,val,true).enabled,false)
  }
})
