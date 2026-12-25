// Run after both offline packages have been built. No credential is
// accessed by this command. Each output must be a fresh directory.
import {resolve} from 'node:path'
import {existsSync} from 'node:fs'
import {writeReaderExamples} from './reader-examples.mjs'
import {fileURLToPath} from 'node:url'
import {publicDirectory as channel} from './contributions.mjs'
import {linkChannel} from './link-channel.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
const full=resolve(process.argv[2]||'dist-shared'),reader=resolve(process.argv[3]||'dist-shared-reader')
if(full===reader||[full,reader].some(existsSync))throw Error('请使用两个不同的新输出目录。')
linkChannel(resolve(root,'dist'),full,channel)
linkChannel(resolve(root,'dist-reader'),reader,channel)
const n=writeReaderExamples(full,reader)
console.log('两个插件均已绑定独立目录，阅读版带 '+n+' 个 GitHub 索引。只有读者同意后才联网查找。')
