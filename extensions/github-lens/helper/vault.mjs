import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {promisify} from 'node:util'

const path=()=>process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'GonglunLens','openai.bin')
const saved=()=>process.platform==='win32'&&Boolean(path()&&existsSync(path()))
export const configured=()=>saved()||Boolean(process.env.OPENAI_API_KEY?.trim())
export async function credential(){
  if(saved()){
    const command="$ErrorActionPreference='Stop'; $env:PSModulePath=$PSHOME+'\\Modules'; $s=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'GonglunLens\\openai.bin'))); try { [Console]::Write(([Net.NetworkCredential]::new('',$s)).Password) } finally { $s.Dispose() }"
    const executable=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    try{
      const {stdout}=await promisify(execFile)(executable,['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:8000,maxBuffer:4096})
      if(/^sk-[A-Za-z0-9_-]{18,}$/.test(stdout))return stdout
    }catch{ /* never include process output in errors */ }
    throw Error('当前 Windows 账户无法读取本机密钥，请重新录入。')
  }
  if(process.env.OPENAI_API_KEY?.trim())return process.env.OPENAI_API_KEY.trim()
  throw Error('还未设置 OpenAI API 密钥。')
}
