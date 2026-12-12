import { resolve } from 'node:path';
import { Store } from '../../server/src/db.js';
import { maintainGitArchive } from './git-archive-maintenance.js';

const [action,directory,keep,extra] = process.argv.slice(2);
const databaseUrl=process.env.DATABASE_URL;
if (!databaseUrl || !directory || extra || !['--check','--compact','--resume'].includes(action) || (keep && action!=='--compact'))
  throw new Error('请设置 DATABASE_URL 后执行 npm run db:git-archive -- --check|--compact|--resume 仓库/gonglun/live [保留批次数]。');
const config={schema:process.env.DATABASE_SCHEMA};
if (action==='--check') {
  console.log(JSON.stringify(await Store.inspect(databaseUrl,config,store=>maintainGitArchive(store,resolve(directory),'check'))));
} else {
  const store=Store.maintenance(databaseUrl,config);
  try {
    const result=await maintainGitArchive(store,resolve(directory),action==='--resume'?'resume':'compact',keep===undefined?1000:Number(keep));
    console.log(JSON.stringify(result));
  } finally {await store.close();}
}
