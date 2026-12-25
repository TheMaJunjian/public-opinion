import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const root=fileURLToPath(new URL('.',import.meta.url))
const base=existsSync(join(root,'插件'))?'本机服务':'helper'
const {launch}=await import(pathToFileURL(join(root,base,'global','demo.mjs')).href)
await launch()
