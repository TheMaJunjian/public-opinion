import {isKey,maxRows,validRows,vocabulary} from './graph.mjs'

// Convert previously reviewed, locally packaged recipes only. No text,
// provider names or author information is copied into the reader index.
export function guideRows(book){
  if(book?.version!==2||!Array.isArray(book.items)||book.items.length>maxRows)throw Error('内置关系索引无效。')
  const rows=[],positions=new Map()
  function insert(key,line=-1,tag=0,to=0){
    if(!isKey(key))throw Error('内置校验值无效。')
    if(!positions.has(key)){
      rows.push([key,line,tag,to])
      positions.set(key,rows.length)
    }else if(line>=0)throw Error('内置关系顺序或编号异常。')
    return positions.get(key)
  }
  for(const item of book.items){
    const target=insert(item.target)
    insert(item.fingerprint,item.line,vocabulary.indexOf(item.relation),target)
  }
  if(!validRows(rows))throw Error('内置关系超出范围。')
  return rows
}
