import {instruction,modelRequest} from './engine.mjs'

// Both providers use the original source lines. The schema has only integer
// pointers and a closed relation vocabulary. No generated text enters a post.
export async function readLocal(batch,schema,ask){
  const {input}=modelRequest(batch)
  if(!batch.context.length&&batch.posts.length===1){
    return {['m'+batch.posts[0].id]:{target:0,relation:'未判定',evidence:1}}
  }
  return ask(instruction,input,schema,1100)
}
