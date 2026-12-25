import {readerOnly} from './edition'

export const githubRoute=/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(discussions|issues|pull)\/(\d+)\/?(?:[?#]|$)/
export function pageAt(href:string){
  const match=href.match(githubRoute)
  if(match){
    const [,repository,kind,number]=match
    const scope='github.com/'+repository.toLowerCase()
    return {url:'https://github.com/'+repository+'/'+kind+'/'+number,scope,repository,kind,number}
  }
  if(readerOnly||!href.startsWith('https://news.ycombinator.com/item?'))return
  const params=new URL(href).searchParams,number=params.get('id')
  // No metadata sharing for paginated, filtered, contextual or user-specific views.
  if(!number||!/^\d{1,14}$/.test(number)||Array.from(params).length!==1)return
  return {url:'https://news.ycombinator.com/item?id='+number,scope:'news.ycombinator.com',repository:'Hacker News',kind:'item',number}
}
export type Page=NonNullable<ReturnType<typeof pageAt>>
export function publicPage(doc:Document,page:Page){
  if(page.kind==='item'){
    return !!doc.querySelector('a[href^="login?"]')&&!doc.querySelector('a[href^="logout"]')&&
      doc.querySelector('tr.athing.submission')?.id===page.number
  }
  const marker=(field:string)=>{
    const metas=doc.head.querySelectorAll<HTMLMetaElement>('meta[name="octolytics-dimension-repository_'+field+'"]')
    return metas.length===1?metas[0].content:''
  }
  return marker('public')==='true'&&marker('nwo').toLowerCase()===page.repository.toLowerCase()
}
export const sectionUrl=(url:string,number=1)=>url.toLowerCase()+(number>1?'#gonglun-section-'+number:'')
