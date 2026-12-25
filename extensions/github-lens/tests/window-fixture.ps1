# A separate, non-activating Windows message window for integration tests.
# This fixture displays only generated examples. No other windows are inspected.
param([Parameter(Mandatory)][string]$WindowName, [Parameter(Mandatory)][string]$StateFile)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
public class SampleMessageWindow : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  [System.Runtime.InteropServices.DllImport("user32.dll")]
  static extern bool SetWindowPos(IntPtr wnd,IntPtr other,int x,int y,int w,int h,uint flags);
  public void BehindAll() {SetWindowPos(Handle,new IntPtr(1),0,0,0,0,19);}
  public SampleMessageWindow() {
    this.SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer,true);
  }
}
'@
[System.Windows.Forms.Application]::EnableVisualStyles()
$win=[SampleMessageWindow]::new()
$win.Text=$WindowName
$win.ShowInTaskbar=$true
$win.StartPosition=[System.Windows.Forms.FormStartPosition]::Manual
$win.Location=[System.Drawing.Point]::new(25,65)
$win.ClientSize=[System.Drawing.Size]::new(470,386)
$win.BackColor=[System.Drawing.Color]::FromArgb(25,30,43)
$win.ForeColor=[System.Drawing.Color]::White
$font=[System.Drawing.Font]::new('Microsoft YaHei',20,[System.Drawing.FontStyle]::Regular,[System.Drawing.GraphicsUnit]::Pixel)
$script:lastState=''
$script:lines=@()
$script:demoImage=$null
$win.Add_Paint({
 param($sender,$evt)
 $g=$evt.Graphics
 $g.TextRenderingHint=[System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
 $g.DrawString('模拟消息窗口 · 本地演练',$font,[System.Drawing.Brushes]::LightSteelBlue,14,13)
 $g.DrawLine([System.Drawing.Pens]::SlateGray,0,55,470,55)
 if($script:demoImage){
   $g.DrawImageUnscaled($script:demoImage,0,58)
   return
 }
 $y=66
 foreach ($line in $script:lines) {
   $g.DrawString($line,$font,[System.Drawing.Brushes]::White,14,$y)
   $y+=41
 }
 $g.DrawLine([System.Drawing.Pens]::SlateGray,0,320,470,320)
 $g.DrawString('框外提示：这里的内容不得进入待选区',$font,[System.Drawing.Brushes]::LightSteelBlue,14,338)
})
$timer=[System.Windows.Forms.Timer]::new()
$timer.Interval=125
$started=[DateTime]::UtcNow
$timer.add_Tick({
 if((([DateTime]::UtcNow)-$started).TotalSeconds -gt 100 -or !(Test-Path -LiteralPath $StateFile)){ $win.Close();return }
 try{$newState=[IO.File]::ReadAllText($StateFile)}catch{return}
 if($newState -eq 'CLOSE'){ $win.Close();return }
 if($newState -eq 'TESTRESIZE'){
  if($win.ClientSize.Width -ne 510){$win.ClientSize=[Drawing.Size]::new(510,400);$win.Invalidate()}
  return
 }
 if($script:lastState -ne $newState){
  if($script:demoImage){$script:demoImage.Dispose();$script:demoImage=$null}
  if($newState.StartsWith('TESTFEED:')){
   try {
    $data=[System.IO.MemoryStream]::new([System.Convert]::FromBase64String($newState.Substring(9)))
    $src=[System.Drawing.Image]::FromStream($data)
    $script:demoImage=[Drawing.Bitmap]::new($src)
    $src.Dispose()
    $data.Dispose()
   }catch{return}
  }
  $script:lastState=$newState
  $script:lines=$newState.Split([char]10)
  $win.Invalidate()
 }
})
$timer.Start()
$win.Add_Shown({$win.BehindAll();[Console]::WriteLine($win.Handle.ToInt64());[Console]::Out.Flush()})
[System.Windows.Forms.Application]::Run($win)
$timer.Dispose()
if($script:demoImage){$script:demoImage.Dispose()}
$font.Dispose()
$win.Dispose()
