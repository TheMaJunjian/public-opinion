$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$vault = Join-Path $env:LOCALAPPDATA 'GonglunLens'
$file = Join-Path $vault 'openai.bin'
$window = New-Object System.Windows.Forms.Form
$window.Text = '公论 · 可选的 OpenAI API 配置'
$window.Font = New-Object System.Drawing.Font('Microsoft YaHei UI',10)
$window.ClientSize = New-Object Drawing.Size(540,225)
$window.StartPosition = 'CenterScreen'
$window.FormBorderStyle = 'FixedDialog'
$window.MaximizeBox = $false
function New-Field($kind,$caption,$x,$y,$w,$h) {
  $field = New-Object "System.Windows.Forms.$kind"
  $field.SetBounds($x,$y,$w,$h)
  $field.Text = $caption
  $window.Controls.Add($field)
  return $field
}
$heading = New-Field Label '输入 OpenAI API 密钥，仅加密保存在当前 Windows 用户下。' 22 18 510 29
$box = New-Field TextBox '' 24 57 488 34
$box.UseSystemPasswordChar = $true
$hint = New-Field Label '本窗口不联网。只有选择 GPT 并确认时，才会将所选讨论发往 OpenAI。' 22 96 494 58
$forget = New-Field Button '删除本机密钥' 24 166 140 36
$forget.Enabled = Test-Path -LiteralPath $file
$cancel = New-Field Button '取消' 292 166 88 36
$save = New-Field Button '加密保存' 390 166 122 36
$window.AcceptButton = $save
$window.CancelButton = $cancel
$cancel.Add_Click({$window.Close()})
$forget.Add_Click({
  if ([Windows.Forms.MessageBox]::Show('删除本机密钥？此操作不会撤销平台上的密钥。','公论','YesNo') -eq 'Yes') {
    Remove-Item -LiteralPath $file
    $window.Close()
  }
})
$save.Add_Click({
  if ($box.Text.Trim() -notmatch '^sk-[A-Za-z0-9_-]{18,}$') {
    $hint.Text = '请检查格式。此处只接受 OpenAI 平台生成的 sk- 开头的密钥。'
    return
  }
  if ((Test-Path -LiteralPath $file) -and [Windows.Forms.MessageBox]::Show('覆盖已有的公论本机密钥？','公论','YesNo') -ne 'Yes') { return }
  try {
    $secret = ConvertTo-SecureString -String $box.Text.Trim() -AsPlainText -Force
    $box.Clear()
    [void][IO.Directory]::CreateDirectory($vault)
    [IO.File]::WriteAllText($file, (ConvertFrom-SecureString -SecureString $secret), [Text.Encoding]::ASCII)
    $secret.Dispose()
    [void][Windows.Forms.MessageBox]::Show('已加密保存在本机。可返回插件刷新模型。若密钥仍在剪贴板，请清除。','公论')
    $window.Close()
  } catch { $hint.Text = '保存失败，请检查本机用户目录权限。' }
})
[void]$window.ShowDialog()
$box.Clear()
$window.Dispose()
