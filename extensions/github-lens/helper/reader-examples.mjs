// Build-time only. Keep the reader's packaged GitHub examples independent
// of public uploads, user credentials, and the local model service.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {guideRows} from './recipes.mjs'

export function writeReaderExamples(full,reader){
  const topics=JSON.parse(readFileSync(new URL('../src/guides.json',import.meta.url),'utf8'))
  const output=join(reader,'guides')
  mkdirSync(output)
  let count=0
  for(const {key,url} of topics){
    if(!url.startsWith('https://github.com/'))continue
    if(!/^[a-z]+$/.test(key))throw Error('示例名无效。')
    const file=key+'.json'
    const book=JSON.parse(readFileSync(join(full,'guides',file),'utf8'))
    if(book.url!==url)throw Error('示例的来源不一致。')
    writeFileSync(join(output,file),JSON.stringify(guideRows(book)),{flag:'wx'})
    count++
  }
  return count
}
