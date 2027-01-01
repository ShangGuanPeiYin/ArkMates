param(
    [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent (Split-Path -Parent $scriptDir)
if (-not $OutDir) {
    $OutDir = Join-Path $repoRoot 'dist'
}
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

$fxDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fxDir 'csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
    throw "Cannot locate .NET Framework 4.8 compiler at $csc"
}

$outExe = Join-Path $OutDir 'ArkMates-Online-Setup.exe'
$icon = Join-Path $repoRoot 'assets\icon.ico'
$manifest = Join-Path $scriptDir 'app.manifest'
$sources = @(
    (Join-Path $scriptDir 'InstallerCore.cs'),
    (Join-Path $scriptDir 'MainForm.cs'),
    (Join-Path $scriptDir 'Program.cs')
)

$args = @(
    '/nologo',
    '/target:winexe',
    '/platform:anycpu',
    '/optimize+',
    '/utf8output',
    "/out:$outExe",
    "/win32icon:$icon",
    "/win32manifest:$manifest",
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll',
    "/reference:$fxDir\System.Net.Http.dll",
    "/reference:$fxDir\System.Web.Extensions.dll"
) + $sources

& $csc @args
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$info = Get-Item -LiteralPath $outExe
$hash = (Get-FileHash -LiteralPath $outExe -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Output ("Built {0} ({1:N1} KiB) sha256:{2}" -f $info.FullName, ($info.Length / 1KB), $hash)
