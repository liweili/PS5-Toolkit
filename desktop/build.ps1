# Build the WinForms desktop host (WebView2) with the .NET Framework 4.8 compiler.
# Source files must be UTF-8 with BOM (Chinese UI strings).
$ErrorActionPreference = 'Stop'
$Csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $Csc)) { throw "csc.exe not found: $Csc" }

$Out = Join-Path $PSScriptRoot 'PS5HubDesktop.exe'
$Icon = Join-Path $PSScriptRoot '..\dist\installer\app.ico'
if (-not (Test-Path $Icon)) { $Icon = Join-Path $PSScriptRoot 'app.ico' }
& $Csc /nologo /target:winexe /out:$Out /win32icon:$Icon `
  /r:System.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll `
  /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Core.dll `
  /r:"$PSScriptRoot\Microsoft.Web.WebView2.Core.dll" `
  /r:"$PSScriptRoot\Microsoft.Web.WebView2.WinForms.dll" `
  (Join-Path $PSScriptRoot 'PS5HubDesktop.cs')
if ($LASTEXITCODE -ne 0) { throw 'compile failed' }
Write-Host ("built: {0} ({1:N0} bytes)" -f $Out, (Get-Item $Out).Length)
