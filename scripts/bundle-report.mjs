import { build } from 'vite';
import { gzipSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import assert from 'node:assert/strict';

const output=process.argv[process.argv.indexOf('--output')+1];
if(!process.argv.includes('--output')||!output)throw new Error('Use --output <report.json>');
let report;
// The release build also contains the migration tool and the offline viewer.
// Measure the final chunks in memory without emptying or rewriting frontend/dist.
await build({root:resolve('frontend'),configFile:resolve('frontend/vite.config.ts'),build:{write:false},plugins:[{
  name:'measure-architecture-bundles',
  generateBundle: {order:'post', handler(_options,bundle) {
    const chunks=Object.values(bundle).filter(item=>item.type==='chunk');
    const closure=(entry)=>{const seen=new Set();const visit=file=>{if(seen.has(file))return;seen.add(file);for(const dep of bundle[file]?.imports??[])visit(dep);};visit(entry);return [...seen];};
    const route=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/pages/MessageWorkbenchPage.tsx')));
    assert.ok(route,'Workbench route chunk is missing');
    const initial=closure(route.fileName);
    const feed=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/pages/FeedPage.tsx')));
    assert.ok(feed,'Discovery route chunk is missing');
    const feedFiles=closure(feed.fileName);
    const reader=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/pages/DiscussionPage.tsx')));
    assert.ok(reader,'Discussion reader route chunk is missing');
    const readerFiles=closure(reader.fileName);
    const entry=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/src/main.tsx')));
    const home=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/pages/HomePage.tsx')));
    assert.ok(entry && home,'Application entry or homepage chunk is missing');
    // Count shared files once across the shell, the home route and its signed-in feed.
    const signedInHome=new Set([...closure(entry.fileName),...closure(home.fileName),...feedFiles]);
    const graph=chunks.find(chunk=>Object.keys(chunk.modules).some(id=>id.endsWith('/components/GraphView.tsx')));
    const graphView=[...new Set([...initial,...(graph ? closure(graph.fileName) : [])])];
    report={createdAt:new Date().toISOString(),node:process.version,route:route.fileName,routeBytes:Buffer.byteLength(route.code),routeGzipBytes:gzipSync(route.code).length,
      feedRouteBytes:Buffer.byteLength(feed.code),feedRouteGzipBytes:gzipSync(feed.code).length,
      readerRouteGzipBytes:gzipSync(reader.code).length,
      readerStaticClosureGzipBytes:readerFiles.reduce((n,file)=>n+gzipSync(bundle[file]?.code??'').length,0),
      feedStaticClosureGzipBytes:feedFiles.reduce((n,file)=>n+gzipSync(bundle[file]?.code??'').length,0),
      signedInHomeFiles:signedInHome.size,
      signedInHomeGzipBytes:[...signedInHome].reduce((n,file)=>n+gzipSync(bundle[file]?.code??'').length,0),
      staticClosureBytes:initial.reduce((n,file)=>n+Buffer.byteLength(bundle[file]?.code??''),0),
      staticClosureGzipBytes:initial.reduce((n,file)=>n+gzipSync(bundle[file]?.code??'').length,0),
      graphViewBytes:graphView.reduce((n,file)=>n+Buffer.byteLength(bundle[file]?.code??''),0),
      graphViewGzipBytes:graphView.reduce((n,file)=>n+gzipSync(bundle[file]?.code??'').length,0),
      chunks:chunks.map(chunk=>({file:chunk.fileName,bytes:Buffer.byteLength(chunk.code),gzipBytes:gzipSync(chunk.code).length,initial:initial.includes(chunk.fileName),imports:chunk.imports,dynamicImports:chunk.dynamicImports,
        modules:Object.entries(chunk.modules).map(([id,info])=>({path:relative(process.cwd(),id).replaceAll('\\','/'),bytes:info.renderedLength})).sort((a,b)=>b.bytes-a.bytes)})).sort((a,b)=>b.bytes-a.bytes)};
    if(process.argv.includes('--check')) {
      assert.ok(report.routeBytes<350000,`Workbench route exceeds 350 KB: ${report.routeBytes}`);
      assert.ok(report.chunks.every(chunk=>chunk.bytes<500000),'A JS chunk exceeds 500 KB');
      const eagerModules=report.chunks.filter(chunk=>chunk.initial).flatMap(chunk=>chunk.modules.map(m=>m.path));
      for(const optional of ['GraphView.tsx','LeaderboardModal.tsx','CorrectionComparisonPopup.tsx'])
        assert.ok(!eagerModules.some(path=>path.endsWith('/'+optional)),`${optional} is loaded eagerly`);
      const feedModules=[...signedInHome].flatMap(file=>Object.keys(bundle[file]?.modules??{}));
      const readerModules=readerFiles.flatMap(file=>Object.keys(bundle[file]?.modules??{}));
      for(const heavy of ['MessageWorkbenchPage.tsx','catalogClient.ts','catalogEngine.ts','GraphView.tsx','useWorkbenchData.ts',
        'gitRepositoryPoints.ts','gitLiveClient.ts','gitMeetingRetry.ts','meetingExchange.ts','wpsMeetingTransport.ts',
        'zhihuArchive.ts','zhihuLocalModel.ts','localDiscussion.ts']) {
        assert.ok(!feedModules.some(path=>path.endsWith('/'+heavy)),`${heavy} is loaded by the discovery homepage`);
        assert.ok(!readerModules.some(path=>path.endsWith('/'+heavy)),`${heavy} is loaded by the discussion reader`);
      }
      assert.ok(report.feedRouteGzipBytes<15000,'Discovery route exceeds 15 KB gzipped');
      assert.ok(report.readerRouteGzipBytes<15000,'Discussion reader route exceeds 15 KB gzipped');
    }
  }}
}]});
await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({routeBytes:report.routeBytes,routeGzipBytes:report.routeGzipBytes,staticClosureBytes:report.staticClosureBytes,staticClosureGzipBytes:report.staticClosureGzipBytes,graphViewBytes:report.graphViewBytes,graphViewGzipBytes:report.graphViewGzipBytes,
  feedRouteGzipBytes:report.feedRouteGzipBytes,feedStaticClosureGzipBytes:report.feedStaticClosureGzipBytes,
  readerRouteGzipBytes:report.readerRouteGzipBytes,readerStaticClosureGzipBytes:report.readerStaticClosureGzipBytes,
  signedInHomeFiles:report.signedInHomeFiles,signedInHomeGzipBytes:report.signedInHomeGzipBytes}));
