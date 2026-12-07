# Deploy to Azure App Service

`deploy.ps1` builds the app, packages it, creates the Azure resources and uploads it. The site then
runs at `https://<app-name>.azurewebsites.net`.

## What you need
- An Azure subscription (free credits are fine) and the **Azure CLI**: `az --version`
- Node.js 20 or later on the PC you deploy from
- The Finnhub key in the environment variable `FINNHUB_API_KEY`, or in the git-ignored `.env`
  file at the repo root. It is optional: without it the app runs on Yahoo data only.

## Steps

1. Sign in (opens a browser window):
   ```powershell
   az login
   ```
2. Try it without changing anything in Azure. This builds and packages the app and runs the safety
   checks, then stops:
   ```powershell
   powershell -ExecutionPolicy Bypass -File azure\deploy.ps1 -AppName YOUR-APP-NAME -DryRun
   ```
3. Deploy for real:
   ```powershell
   powershell -ExecutionPolicy Bypass -File azure\deploy.ps1 -AppName YOUR-APP-NAME
   ```

`YOUR-APP-NAME` must be unique across all of Azure (letters, numbers and hyphens). It becomes part
of the address.

## Options
| Option | Default | Meaning |
|---|---|---|
| `-Sku` | `B1` | `F1` is free but the app sleeps when idle (no Always On). `B1` is Basic and paid. |
| `-Location` | `canadacentral` | Azure region. |
| `-ResourceGroup` | `rg-stock-live` | Everything is created inside this group. |
| `-PlanName` | `plan-stock-live` | The App Service plan. |
| `-Runtime` | `NODE:24-lts` | Run `az webapp list-runtimes --os-type linux` for the choices. |
| `-DryRun` | off | Package only. Nothing in Azure is changed. |
| `-SkipBuild` | off | Reuse the existing `client\dist`. |

## What the script sets in Azure
- `NODE_ENV=production`, so the server uses the port Azure gives it and serves the built page
- **WebSockets on** (the live price stream needs them)
- **Always On** on every plan except F1 (so the app does not unload after 20 minutes idle)
- HTTPS only, HTTP/2, TLS 1.2 or later, FTP off
- The Finnhub key as an app setting (encrypted by Azure at rest, never in the zip)
- A health check on `/api/health`

## Updating later
Run the same command again. It reuses the group, plan and app, and uploads the new package.

The script checks that the site is serving the build you just made: every build gives the page's script file a new name, and the script compares that name with what the live site returns. Azure's upload sometimes answers "504 GatewayTimeout" while its deployment service warms up. The script then checks the site and, if the new build is not live after about a minute, sends the package once more. It only says LIVE when the new build is actually being served.

Close the local dev server (the app on localhost) before deploying. On Windows it holds a build tool open, and the build step then fails with "EPERM".

## Look at the logs
```powershell
az webapp log config --name YOUR-APP-NAME --resource-group rg-stock-live --docker-container-logging filesystem
az webapp log tail   --name YOUR-APP-NAME --resource-group rg-stock-live
```

## Remove everything (stops the charges)
```powershell
az group delete --name rg-stock-live
```

## Cost
`F1` is free. `B1` is billed per hour while it exists, even when idle, so delete the group if you
stop using it. Check the current price on the Azure pricing page.

## Good to know
- The Finnhub key is sent to Azure as an app setting. Anyone with Contributor access to the
  subscription can read it in the portal.
- Yahoo sometimes refuses cloud servers' requests, as it did on Render. The app already falls back
  to other sources, but a few features may be thinner than on your PC.
- The package is built on this PC with `npm ci --omit=dev`, so Azure does not need to build anything.
