import { spawnSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const fields = {users:[300,1,20000],members:[0,0,20000],rooms:[1,1,20000],seconds:[60,1,86400],
  ramp:[10,0,3600],publishMs:[2000,50,3600000],memory:[1024,384,8192],githubMs:[0,0,5000],guard:[96,60,100],
  streams:[20000,0,20000],edgeMiB:[0,0,8192],gzip:[0,0,1],history:[0,0,10000],
  writers:[1,1,1000],burst:[1,1,1000],leave:[0,0,3600]};
const {values} = parseArgs({options:Object.fromEntries([...Object.keys(fields),'proxy'].map(key=>[key,{type:'string'}]))});
const proxy = values.proxy ?? 'caddy';
if (!['caddy','nginx'].includes(proxy)) throw Error('Invalid --proxy, choose caddy or nginx');
const memberWrites = values.writers === 'members';
const options = Object.fromEntries(Object.entries(fields).map(([key,[fallback,low,high]])=>{
  const value=Number(key==='writers' && memberWrites ? fallback : values[key]??fallback);
  if (!Number.isSafeInteger(value) || value<low || value>high) throw Error('Invalid --'+key);
  return [key,value];
}));
if (options.members>options.users || options.rooms>options.users) throw Error('members and rooms must not exceed users');
if (memberWrites) {
  if (!options.members || options.members%options.rooms) throw Error('--writers=members needs a positive multiple of rooms in --members');
  options.writers=options.members;
}
options.memberWrites=memberWrites;
if (options.burst>options.writers) throw Error('burst must not exceed writers');
if (Math.ceil(options.seconds*1000/options.publishMs)*options.burst>2_000_000) throw Error('Choose at most two million publications');
if (proxy!=='caddy' && options.edgeMiB) throw Error('--edgeMiB only applies to Caddy');
options.proxy=proxy;
const root = resolve(tmpdir());
const workspace = mkdtempSync(join(root,'gonglun-soak-')), job = 'gl-soak-'+randomBytes(6).toString('hex');
const client=job+'-driver', here=resolve('scripts/git-live-soak');
const settings = 'SOAK_OPTIONS='+JSON.stringify(options);
function docker(args,soft=false) {
  const result=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,maxBuffer:2**22});
  if (result.status!==0 && !soft) throw Error(result.error?.message ?? result.stderr.slice(-1800));
  return result.stdout?.trim();
}
let serving=false, built=false, cleaned=false;
function cleanup(){
  if (cleaned) return;
  cleaned=true;
  if(serving) docker(['rm','-fv',client,job],true);
  if(built) docker(['image','rm',job],true);
  if (dirname(workspace) === root && workspace.startsWith(join(root,'gonglun-soak-'))) {
    rmSync(workspace,{recursive:true,force:true});
  }
}
for(const event of ['SIGINT','SIGTERM']) process.on(event,()=>{cleanup();process.exit(130);});
try {
  // Allowlist the build context; local secrets, databases and user data cannot be copied.
  for (const file of ['package.json','package-lock.json','frontend/package.json','packages/core/package.json','apps/server/package.json']) {
    mkdirSync(dirname(join(workspace,file)),{recursive:true});
    copyFileSync(file,join(workspace,file));
  }
  copyFileSync(join(here,'Dockerfile'),join(workspace,'Dockerfile'));
  writeFileSync(join(workspace,'boot.sh'),readFileSync(join(here,'boot.sh'),'utf8').replaceAll('\r',''));
  const config=proxy==='nginx'
    ? readFileSync('deploy/nginx.conf.template','utf8').replaceAll('${DOMAIN}','localhost')
    : readFileSync('deploy/Caddyfile','utf8').replace('{$DOMAIN} {','localhost {\n    tls internal');
  // All three processes share one isolated loopback. There is no Compose DNS in this network.
  writeFileSync(join(workspace,'proxy.conf'),config.replace('api:3000 resolve','api:3000').replaceAll('api:3000','127.0.0.1:3000'));
  await build({entryPoints:[join(here,'server.mjs'),join(here,'clients.mjs')],bundle:true,platform:'node',
    outdir:workspace,format:'esm',outExtension:{'.js':'.mjs'},external:['express','zod','pg','imapflow','nodemailer']});
  console.log(JSON.stringify({job,options}));
  docker(['build','-q','--tag',job,'--build-arg','PROXY='+proxy,workspace]);
  built=true;
  const ram=options.memory+'m';
  const shared=['--ulimit','nofile=65536:65536','-e',settings];
  docker(['run','-d','--name',job,'--network','none','--cpus','1','--memory',ram,'--memory-swap',ram,
    '-e','GONGLUN_GIT_STREAM_LIMIT='+options.streams,
    ...(options.edgeMiB?['-e','GOMEMLIMIT='+options.edgeMiB+'MiB']:[]),...shared,job]);
  serving=true;
  for(let i=0;!docker(['logs',job]).includes('soak-ready');i++){
    if (i>60 || docker(['inspect','-f','{{.State.Running}}',job])!=='true') throw Error('Test stack did not start');
    await delay(500);
  }
  const proc=spawn('docker',['run','--rm','--name',client,'--network','container:'+job,
    ...shared,'--entrypoint','node',job,'/app/clients.mjs'],{stdio:'inherit',windowsHide:true});
  const code=await new Promise((done,fail)=>{proc.once('error',fail);proc.once('exit',done);});
  if (code!==0) throw Error('Isolated load did not meet the requested target');
} catch(error) {
  if(serving){
    const logs=spawnSync('docker',['logs',job],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
    console.error((logs.stdout+logs.stderr).split('\n').filter(row=>!row.includes('context canceled')).slice(-12).join('\n').slice(-2400));
    console.error(docker(['inspect','-f','oom={{.State.OOMKilled}} exit={{.State.ExitCode}}',job],true));
  }
  throw error;
} finally {cleanup();}
