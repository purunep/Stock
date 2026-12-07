<#
  Deploys Live Stock Chart to Azure App Service (Linux, Node).

  What it does, in order:
    1. Builds the web page (client/dist) on this PC.
    2. Packages the app: the server, its production packages, the built page. No .env, no
       video folder, no speech key.
    3. Creates the resource group, the plan and the web app (skipped if they already exist).
    4. Sets the app settings (production, WebSockets on, Always On when the plan allows).
    5. Uploads the package and checks /api/health.

  Run from the repo root, after `az login`:
      powershell -ExecutionPolicy Bypass -File azure\deploy.ps1 -AppName my-stock-chart -DryRun
      powershell -ExecutionPolicy Bypass -File azure\deploy.ps1 -AppName my-stock-chart

  Safe to re-run: each step checks what already exists first.
  The Finnhub key comes from FINNHUB_API_KEY or the git-ignored .env file, and is sent to Azure
  as an app setting. It is never written into the package.
#>
param(
  [Parameter(Mandatory = $true)] [string] $AppName,               # becomes <AppName>.azurewebsites.net; unique across Azure
  [string] $ResourceGroup = 'rg-stock-live',
  [string] $Location = 'canadacentral',
  [string] $PlanName = 'plan-stock-live',
  [ValidateSet('F1', 'B1', 'B2', 'P0v3')] [string] $Sku = 'B1',   # F1 = free (sleeps, no Always On); B1 = Basic
  [string] $Runtime = 'NODE:24-lts',
  [switch] $DryRun,                                               # build and package only; change nothing in Azure
  [switch] $SkipBuild                                             # reuse the existing client/dist
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$root = (Get-Location).Path
$out = Join-Path $root 'azure\out'
$stage = Join-Path $out 'stage'
$zip = Join-Path $out 'app.zip'

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nSTOP: $text" -ForegroundColor Red; exit 1 }

# Every az call goes through these three helpers, which send the CLI's warnings and errors to a
# log file. Without that, PowerShell treats any text on stderr (even a harmless Python warning, or
# the "not found" message from a `show`) as a script failure and stops.
# Note: PowerShell names are not case sensitive, so a helper called "az" would call itself.
$script:AzLog = Join-Path $env:TEMP 'stock-live-az.log'
if (Test-Path $script:AzLog) { Remove-Item $script:AzLog -Force }

# PowerShell 5.1 turns anything a program writes to stderr into an error when the script uses
# $ErrorActionPreference = 'Stop', before a redirect can catch it. So each call below relaxes that
# setting just for the az command, and the exit code (not stderr) decides success.
$env:PYTHONWARNINGS = 'ignore'   # hides the Azure CLI's harmless "32-bit Python" warning
function Invoke-Az([string[]]$a) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $o = & az.cmd @a 2>> $script:AzLog } finally { $ErrorActionPreference = $prev }
  return ,$o
}
function AzOut {            # returns the command's output
  $o = Invoke-Az $args
  return $o
}
function AzMust {           # runs a command and stops the script if it fails
  $null = Invoke-Az $args
  if ($LASTEXITCODE -ne 0) {
    $why = (Get-Content $script:AzLog -Tail 8 -ErrorAction SilentlyContinue) -join "`n"
    Fail "az $($args[0]) $($args[1]) $($args[2]) failed (exit $LASTEXITCODE).`n$why"
  }
}
function AzExists([string[]]$cmd) {   # true if the resource exists (`show` fails when it does not)
  $null = Invoke-Az $cmd
  return ($LASTEXITCODE -eq 0)
}

# ---- 0. checks -------------------------------------------------------------------------
Step '0. Checking this PC'
if ($AppName -notmatch '^[a-zA-Z0-9][a-zA-Z0-9-]{0,58}[a-zA-Z0-9]$') { Fail "App name '$AppName' must be 2-60 letters, numbers or hyphens, not starting or ending with a hyphen." }
if (-not (Get-Command az.cmd -ErrorAction SilentlyContinue)) { Fail 'The Azure CLI (az) is not installed.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed.' }
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $tar)) { Fail 'Windows tar.exe was not found, so the package cannot be made.' }
$cliVersion = (((AzOut version -o json) -join "`n" | ConvertFrom-Json).'azure-cli')
Write-Host "Node $(node -v), Azure CLI $cliVersion"
Write-Host "Plan $Sku in $Location, runtime $Runtime"

# Finnhub key: environment first, then the git-ignored .env file. Optional.
$finnhub = $env:FINNHUB_API_KEY
if (-not $finnhub -and (Test-Path (Join-Path $root '.env'))) {
  $line = Get-Content (Join-Path $root '.env') | Where-Object { $_ -match '^\s*FINNHUB_API_KEY\s*=' } | Select-Object -First 1
  if ($line) { $finnhub = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'") }
}
if ($finnhub) { Write-Host 'Finnhub key: found (sent as an app setting, not put in the package).' }
else { Write-Host 'Finnhub key: not found. The app runs without Finnhub news and live trades.' -ForegroundColor Yellow }

# ---- 1. build --------------------------------------------------------------------------
if (-not $SkipBuild) {
  Step '1. Building the web page'
  Push-Location (Join-Path $root 'client')
  try {
    npm ci --include=dev; if ($LASTEXITCODE) { Fail 'npm ci failed in client.' }
    npm run build; if ($LASTEXITCODE) { Fail 'The client build failed.' }
  } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $root 'client\dist\index.html'))) { Fail 'client\dist\index.html is missing. Run without -SkipBuild.' }

# ---- 2. package ------------------------------------------------------------------------
Step '2. Packaging'
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Path "$stage\server", "$stage\client" -Force | Out-Null
Copy-Item (Join-Path $root 'server\src') "$stage\server\src" -Recurse
Copy-Item (Join-Path $root 'server\package.json') "$stage\server\"
Copy-Item (Join-Path $root 'server\package-lock.json') "$stage\server\"
Copy-Item (Join-Path $root 'client\dist') "$stage\client\dist" -Recurse
# A top-level package.json so `npm start` runs the server, as it does on Render.
@'
{
  "name": "stock-live",
  "version": "1.0.0",
  "private": true,
  "engines": { "node": ">=20" },
  "scripts": { "start": "node server/src/index.js" }
}
'@ | Set-Content -Path "$stage\package.json" -Encoding utf8
# Production packages only, installed here so Azure has nothing to build.
Push-Location "$stage\server"
try { npm ci --omit=dev --no-audit --no-fund; if ($LASTEXITCODE) { Fail 'npm ci --omit=dev failed in server.' } } finally { Pop-Location }

# Safety net: nothing secret or unrelated may be in the package.
$bad = Get-ChildItem $stage -Recurse -Force -File | Where-Object { $_.Name -match '^\.env' -or $_.FullName -match '[\\/]video[\\/]' -or $_.Name -eq 'speech.json' }
if ($bad) { Fail "These files must not be deployed: $($bad.FullName -join ', ')" }
if ($finnhub) {
  $leak = Get-ChildItem $stage -Recurse -Force -File | Where-Object { $_.FullName -notmatch 'node_modules' -and (Select-String -Path $_.FullName -SimpleMatch $finnhub -Quiet) }
  if ($leak) { Fail "The Finnhub key appears in: $($leak.FullName -join ', ')" }
}

Push-Location $stage
try { & $tar -a -c -f $zip *; if ($LASTEXITCODE) { Fail 'Could not create the package.' } } finally { Pop-Location }
$mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "Package ready: $zip ($mb MB)"

if ($DryRun) {
  Step 'DRY RUN: stopping here. Nothing was changed in Azure.'
  Write-Host "Would use: resource group $ResourceGroup, plan $PlanName ($Sku), web app $AppName ($Runtime), region $Location."
  Write-Host "Would set: NODE_ENV=production, WebSockets on, Always On $(if ($Sku -eq 'F1') { 'off (F1 has no Always On)' } else { 'on' }), HTTPS only."
  exit 0
}

# ---- 3. sign in ------------------------------------------------------------------------
Step '3. Azure sign-in'
if (-not (AzExists @('account', 'show'))) { Fail 'Not signed in. Run: az login' }
$acct = (AzOut account show -o json) -join "`n" | ConvertFrom-Json
Write-Host "Subscription: $($acct.name)"

# ---- 4. resources (each one created only if missing) -----------------------------------
Step '4. Resource group, plan and web app'
if (AzExists @('group', 'show', '--name', $ResourceGroup)) { Write-Host "Resource group ${ResourceGroup}: exists" }
else { AzMust group create --name $ResourceGroup --location $Location --output none; Write-Host "Resource group ${ResourceGroup}: created" }

if (AzExists @('appservice', 'plan', 'show', '--name', $PlanName, '--resource-group', $ResourceGroup)) { Write-Host "Plan ${PlanName}: exists" }
else { AzMust appservice plan create --name $PlanName --resource-group $ResourceGroup --location $Location --sku $Sku --is-linux --output none; Write-Host "Plan ${PlanName}: created ($Sku)" }

if (AzExists @('webapp', 'show', '--name', $AppName, '--resource-group', $ResourceGroup)) { Write-Host "Web app ${AppName}: exists" }
else { AzMust webapp create --name $AppName --resource-group $ResourceGroup --plan $PlanName --runtime $Runtime --output none; Write-Host "Web app ${AppName}: created" }

# ---- 5. settings -----------------------------------------------------------------------
Step '5. Settings'
$settings = @('NODE_ENV=production', 'SCM_DO_BUILD_DURING_DEPLOYMENT=false')
if ($finnhub) { $settings += "FINNHUB_API_KEY=$finnhub" }
AzMust webapp config appsettings set --name $AppName --resource-group $ResourceGroup --settings @settings --output none
$cfg = @('--web-sockets-enabled', 'true', '--http20-enabled', 'true', '--min-tls-version', '1.2', '--ftps-state', 'Disabled', '--startup-file', 'npm start')
if ($Sku -ne 'F1') { $cfg += @('--always-on', 'true') } else { Write-Host 'F1 plan: Always On is not available, so the app sleeps when idle.' -ForegroundColor Yellow }
AzMust webapp config set --name $AppName --resource-group $ResourceGroup @cfg --output none
AzMust webapp update --name $AppName --resource-group $ResourceGroup --https-only true --output none
Write-Host 'Settings applied.'

# ---- 6. upload -------------------------------------------------------------------------
Step '6. Uploading the package'
# Azure's deployment service (Kudu) often answers 504 while it warms up, even though the upload
# arrived. So a failed upload is not the end: retry once, then judge the result by what the site
# is actually serving. The page's script file name changes with every build, so it is a reliable
# way to tell the new version from the old one.
$bundle = $null
$html = Get-Content (Join-Path $root 'client\dist\index.html') -Raw
if ($html -match 'assets/(index-[A-Za-z0-9_-]+\.js)') { $bundle = $Matches[1] }
if (-not $bundle) { Fail 'Could not find the script file name in client\dist\index.html.' }

function Send-Package {
  $null = Invoke-Az @('webapp', 'deploy', '--name', $AppName, '--resource-group', $ResourceGroup, '--src-path', $zip, '--type', 'zip', '--clean', 'true', '--restart', 'true', '--output', 'none')
  return ($LASTEXITCODE -eq 0)
}
$url = "https://$AppName.azurewebsites.net"
function Live-Bundle {
  try { $p = (Invoke-WebRequest "$url/" -UseBasicParsing -TimeoutSec 30).Content; if ($p -match 'assets/(index-[A-Za-z0-9_-]+\.js)') { return $Matches[1] } } catch { }
  return $null
}

$sent = Send-Package
if ($sent) { Write-Host 'Upload finished.' }
else {
  Write-Host 'Azure reported an error on the upload (often a timeout in its deployment service). Checking what the site is serving...' -ForegroundColor Yellow
}

# ---- 7. check --------------------------------------------------------------------------
Step '7. Checking the site'
$retried = $false
$ok = $false
for ($i = 1; $i -le 24; $i++) {
  $live = Live-Bundle
  if ($live -eq $bundle) {
    try { $r = Invoke-RestMethod "$url/api/health" -TimeoutSec 30; if ($r.ok) { $ok = $true; break } } catch { }
  }
  # If the new build is not live after about a minute and the upload had failed, send it once more.
  if (-not $retried -and -not $sent -and $i -eq 6) {
    Write-Host 'The new version is not live yet. Sending the package once more...' -ForegroundColor Yellow
    $retried = $true
    $sent = Send-Package
  }
  Start-Sleep -Seconds 10
}

if ($ok) {
  Write-Host "`nLIVE: $url  (serving $bundle, the build you just made)" -ForegroundColor Green
  Write-Host 'Open it, then check that the live price updates and that news loads.'
} else {
  $live = Live-Bundle
  Write-Host "`nThe site is NOT serving the new build yet." -ForegroundColor Red
  Write-Host "  new build : $bundle"
  Write-Host "  live site : $(if ($live) { $live } else { 'no answer' })"
  Write-Host "Read the log: az webapp log tail --name $AppName --resource-group $ResourceGroup"
  Write-Host 'Run this script again; it is safe to repeat.'
  exit 1
}
