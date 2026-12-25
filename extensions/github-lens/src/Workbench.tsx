import Navbar from '../../../frontend/src/components/Navbar'
import type {ReactNode} from 'react'
import {useEffect,useMemo,useState,useLayoutEffect,useRef,Suspense} from 'react'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {AuthProvider} from '../../../frontend/src/context/AuthContext'
import {InterfaceZoomContext} from '../../../frontend/src/context/InterfaceZoomContext'
import {LocalDocumentHostContext,type LocalDocumentHost,type LocalDocumentChange,type OfferComments} from '../../../frontend/src/context/LocalDocumentHost'
import LocalFileViewer from '../../../frontend/src/components/LocalFileViewer'
import OperationFeedback from '../../../frontend/src/components/OperationFeedback'
import ErrorBoundary from '../../../frontend/src/components/ErrorBoundary'
import {localFileEntry} from '../../../frontend/src/utils/exportViewerSession'
import type {ExportData} from '../../../frontend/src/api/client'
import {useSkinMotion} from '../../../frontend/src/theme/useSkinMotion'
import {locate} from './transport'
import {Sources} from './Sources'
import type {InputReader} from './readers'
import {registerLive} from './live'
import {readerOnly} from './edition'

const releaseModels=readerOnly?undefined:registerLive()

export interface Opened {
  back:()=>void
  data:ExportData
  discussionLayoutId:string
  excerpts:Map<string,string>
  save:LocalDocumentHost['save']
  original?:InputReader
  bindNavigation?:LocalDocumentHost['bindNavigation']
  warn:(message:string)=>void
}
function Leave({back}:{back:()=>void}){useEffect(back,[back]);return null}
export default function Workbench({opened,zoom,embedded}:{opened:Opened;zoom:number;embedded?:{left:ReactNode;right:ReactNode}}){
  const [entry]=useState(()=>localFileEntry(opened.data))
  const [change,setChange]=useState<LocalDocumentChange|null>(null)
  const [offer,setOffer]=useState<OfferComments|null>(null)
  useEffect(()=>releaseModels,[])
  const shell=useRef<HTMLDivElement>(null)
  const bounds=useRef<HTMLDivElement>(null)
  useSkinMotion()
  useLayoutEffect(()=>{
    const element=shell.current,box=bounds.current
    if(!element||!box)return
    const measure=()=>{box.style.width=Math.ceil(element.getBoundingClientRect().width-.1)+'px'}
    const observer=new ResizeObserver(measure)
    observer.observe(element)
    measure()
    window.dispatchEvent(new Event('resize'))
    return ()=>observer.disconnect()
  },[zoom])
  const host=useMemo<LocalDocumentHost>(()=>({
    discussionLayoutId:opened.discussionLayoutId,
    save:opened.save,bindNavigation:opened.bindNavigation,
    bindInput:readerOnly?undefined:apply=>{
      setChange(()=>apply)
      return ()=>setChange((current:LocalDocumentChange|null)=>current===apply?null:current)
    },
    bindReview:readerOnly?undefined:accept=>{
      setOffer(()=>accept)
      return ()=>setOffer((current:OfferComments|null)=>current===accept?null:current)
    },
    excerpt:anchor=>opened.excerpts.get(anchor),
    locatePost:window.top===window.self?undefined:anchor=>void locate(anchor,opened.excerpts.get(anchor)).then(ok=>{
      if(!ok)opened.warn('原帖的页内位置已改变，请重新读取。')
    })
  }),[opened])
  return <AuthProvider localOnly>
    <LocalDocumentHostContext.Provider value={host}>
      <OperationFeedback/>
      <ErrorBoundary fallback={<div role="alert">工作台未能打开文档，请返回生成页重试。</div>}>
        <MemoryRouter initialEntries={[entry]}>
          <InterfaceZoomContext.Provider value={zoom}>
            <div className="gh-workbench-container">
              <div ref={bounds} className="gh-bounds">
              <div ref={shell} className="app-shell min-h-screen min-w-0 flex flex-col bg-[color:var(--surface-101010)]" style={{transform:zoom===1?'none':'scale('+zoom+')',
                transformOrigin:'top left',width:'max-content',minWidth:(100/zoom)+'vw',minHeight:(100/zoom)+'dvh'}}>
                <Navbar embedded={embedded&&!readerOnly?{left:embedded.left,right:<>
                  <Sources change={change} offer={offer} original={opened.original}/>{embedded.right}
                </>}:embedded}/>
                <main className="flex-1 flex flex-col min-w-0">
                <Suspense fallback={null}>
                  <Routes>
                    <Route path={entry.pathname} element={<LocalFileViewer/>}/>
                    <Route path="*" element={<Leave back={opened.back}/>}/>
                  </Routes>
                </Suspense>
                </main>
              </div>
              </div>
            </div>
          </InterfaceZoomContext.Provider>
        </MemoryRouter>
      </ErrorBoundary>
    </LocalDocumentHostContext.Provider>
  </AuthProvider>
}
