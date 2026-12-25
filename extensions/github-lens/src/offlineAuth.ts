// Only the extension build uses this module. The embedded local workbench has
// no account connection and never needs the website's hosted popup SDK.
export const hasGitHubHostedAuth=()=>false
export async function prepareGitHubHostedAuth(){}
export async function signOutGitHubHostedAuth(){}
export async function authorizeGitHub():Promise<never>{
  throw Error('本地阅览无需连接 GitHub 账号。')
}
