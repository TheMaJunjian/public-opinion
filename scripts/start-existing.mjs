import { databaseConfiguration, verifyExistingDatabase } from './image-database.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

// The automatic updater only asks this process for a read-only migration plan.
const automatic = process.argv.includes('--auto');
const checking = automatic || process.argv.includes('--check');
try {
  const configuration = databaseConfiguration(process.env);
  const {stdout}=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../apps/migrate/dist/startup-cli.js',import.meta.url)),
    ...(checking?['--plan']:[])],{env:{...process.env,DATABASE_URL:configuration.url,DATABASE_SCHEMA:configuration.schema},maxBuffer:1024*1024});
  const prepared=JSON.parse(stdout);
  if (automatic && (prepared.legacy || !Array.isArray(prepared.pending) || configuration.rehearsal)) {
    throw new Error('Automatic updates require an existing native production database');
  }
  if(checking&&prepared.legacy){console.log('Existing legacy database verified');process.exit(0);}
  if(!checking)configuration.schema=prepared.schema;
  const verified = await verifyExistingDatabase(configuration,undefined,undefined,{allowPending:checking});
  if (automatic) console.log(verified.database, verified.schema, prepared.pending.length);
  else console.log('Existing database verified:', JSON.stringify(verified));
  if (!checking) {
    process.env.DATABASE_URL = configuration.url;
    process.env.DATABASE_SCHEMA = configuration.schema;
    await import('../apps/server/dist/main.js');
  }
} catch (error) {
  const {showStartupFailure,logStartupFailure}=await import('../apps/server/dist/startup-failure.js');
  if(checking){
    // A disposable preflight must exit, rather than opening a listener.
    logStartupFailure(error);
    process.exitCode = 1;
  }else await showStartupFailure(error);
}
