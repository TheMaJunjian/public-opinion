import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {validChannel} from './graph.mjs'
import {validToken,writerOptions} from './publisher.mjs'

// Only the operator's helper can open the Windows profile. No browser,
// including the author extension, receives the publishing secret.
export async function privateWriter(){
  const explicit=writerOptions()
  if(explicit)return explicit
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA||
    !existsSync(join(process.env.LOCALAPPDATA,'GonglunLens','shared-index-040.bin')))return null
  const command="$ErrorActionPreference='Stop'; $env:PSModulePath=$PSHOME+'\\Modules'; $s=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'GonglunLens\\shared-index-040.bin'))); try { [Console]::Write(([Net.NetworkCredential]::new('',$s)).Password) } finally { $s.Dispose() }"
  try{
    const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const {stdout}=await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,timeout:10000,maxBuffer:4096})
    const {channel,token}=JSON.parse(stdout)
    if(validChannel(channel)&&channel.origin.startsWith('https:')&&validToken(token))return {channel,token}
  }catch{/* Never log child output or error objects. */}
  throw Error('当前 Windows 用户无法打开目录凭据。本次仅本地整理。')
}
