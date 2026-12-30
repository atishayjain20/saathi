# Going live: Oracle VM + GitHub Pages + Cloudflare R2

This is the founders' checklist. Everything else (Docker, Caddy, backups, CI/CD) is already in this repository.
Each step says who does it and how to check it worked. Do the steps in order.

```
Phone browser
  |-- https://<github-user>.github.io/saathi/        GitHub Pages   (the website)
  |-- https://api.<ip-with-dashes>.sslip.io          Oracle VM: Caddy -> API -> Postgres   (+ nightly backup)
        (a real domain later: https://api.<domain>)
                                   |-- Cloudflare R2  bucket 1: photos and ID images (private)
                                   |-- Cloudflare R2  bucket 2: database backups (private, kept 7 days)
```

## 0. Two things to decide first

1. **SMS needs MSG91, set up by a founder.** Production sends the login code through MSG91 (`SMS_PROVIDER=msg91`), and the API
   refuses `console` in production on purpose (console prints every login code in the server logs). Do not work around it.
   Setup, in this order (DLT approval takes days, so start early):
   1. Create the MSG91 account and complete its KYC.
   2. Register your company on a DLT portal (the telecom operators require it for every SMS in India), register a
      **sender ID (header)** and a **content template** for the login code, for example
      `Your Saathi login code is ##OTP##. Do not share it with anyone.`
   3. In the MSG91 dashboard, SMS, Templates: add that template, link the DLT template id, and wait until it shows as approved.
   4. Copy two values into `.env.production` on the VM (section 5): `MSG91_AUTH_KEY` (dashboard, API / authkey) and
      `MSG91_OTP_TEMPLATE_ID` (the approved template's id). If your template calls the code variable something other than
      `OTP`, set `MSG91_OTP_VAR` to that name (case matters). Keep `SMS_PROVIDER=msg91`.
   5. Redeploy (section 7). The API refuses to boot if the key or the template id is missing; check `dc logs api`.
   Until the values exist you can do steps 1 to 8 and the backup and restore test; the API container will stop at boot
   with `MSG91_AUTH_KEY` / `MSG91_OTP_TEMPLATE_ID` errors. If MSG91 is down or refuses a send, the user sees "We could not send
   the code" (HTTP 503) and the failed attempt does not count against their 3 codes per 10 minutes. The log line starting
   `MSG91 refused the SMS` gives the HTTP status and MSG91's reason (it never contains the code or the key).
   The first real send has not been tested against MSG91 (no account existed when this was built): test it once with your own
   phone before launch, and confirm the template variable name matches `MSG91_OTP_VAR`.
   **No business registered, so no DLT? Use the MSG91 OTP widget instead** (`SMS_PROVIDER=msg91widget`). Its default setup sends the
   login SMS without a DLT template, and MSG91 makes and checks the code itself. Founder steps:
   1. Create the MSG91 account and complete its KYC.
   2. In the MSG91 dashboard, OTP, Widget: create an OTP widget with the **default setup**. Settings: **captcha OFF** (the server
      calls the widget directly and cannot solve a captcha), invisible OTP off, **OTP length 6** (the app only accepts 6 digits),
      SMS as the channel.
   3. Set a **monthly cap** on spending or messages (MSG91 billing / widget limits), because the widget sends real paid SMS.
   4. Copy two values: `MSG91_AUTH_KEY` (dashboard, API / authkey) and `MSG91_WIDGET_ID` (the widget's id). Put them in
      `.env.production` on the VM (section 5), or in the Render environment (Temporary section), and set `SMS_PROVIDER=msg91widget`.
      `MSG91_OTP_TEMPLATE_ID` and `MSG91_OTP_VAR` are not used with the widget.
   5. Redeploy (section 7). The API refuses to boot if the key or the widget id is missing; check `dc logs api`.
   The failure behaviour is the same as above (503 "We could not send the code"; a send that fails does not count against the limits).
   If MSG91 cannot be reached while a user types the code, the user sees "We could not check the code" (503); that attempt still counts
   toward the 5 allowed. The log lines starting `MSG91 refused the OTP`, `MSG91 did not approve an OTP`, `MSG91 failed`, `MSG91 did not answer` or `MSG91 request failed` give the HTTP status and MSG91's reason (never the code, the key or the phone number).
   The widget path has only been tested with mocks: MSG91's published API description shows only its error answers, so the success
   answer (`type: "success"`, request id in `message`) is an assumption. Test one real login with your own phone before launch.
2. **Addresses.** No domain is needed to start.
   - Website: `https://<github-user>.github.io/<repository>/` (GitHub Pages). Its origin is `https://<github-user>.github.io`,
     with no path. `WEB_ORIGIN` and the R2 CORS rule use that origin.
   - API: the VM's public IP with dashes, as a free [sslip.io](https://sslip.io) name: IP `203.0.113.7` becomes
     `api.203-0-113-7.sslip.io`. Caddy gets a Let's Encrypt certificate for it. This guide writes it as `<api-host>`.
   - Limits of sslip.io: it shares Let's Encrypt's weekly certificate limit with everyone who uses it (Caddy then falls back
     to ZeroSSL by itself, but a bad week can delay the first certificate), and the name changes if the IP changes (keep the
     reserved IP from step 1). Move to a real domain before a public launch: it needs only config changes (step 2).

## 1. Create the Oracle VM (founder, Oracle account)

1. Oracle Cloud console, home region **India (Mumbai or Hyderabad)**. The region cannot be changed later.
2. Compute, Create instance: image **Ubuntu 24.04**, shape **VM.Standard.A1.Flex** (Ampere ARM, Always Free; 2 OCPU and
   12 GB is plenty). If you see "Out of capacity", retry later or in another availability domain.
3. Add your SSH public key. Keep the private key safe (password manager).
4. Networking: attach a **reserved public IP**. In the subnet's security list (or network security group) add ingress
   rules for **TCP 80** and **TCP 443** from `0.0.0.0/0`. Keep **TCP 22** (SSH). Add nothing else: Postgres is never exposed.
5. Ubuntu's own firewall on Oracle images blocks 80/443 by default:
   ```
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
6. Install Docker (official convenience script) and let your user run it:
   ```
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER      # log out and in again
   docker compose version             # must print v2.x
   ```
7. Check: `docker run --rm hello-world` works. Ampere is arm64, which is what the pipeline builds.

## 2. API address (founder)

Without a domain (the default):
1. Take the VM's reserved public IP from step 1 and replace dots with dashes: `203.0.113.7` -> `api.203-0-113-7.sslip.io`.
2. Check: `dig +short api.203-0-113-7.sslip.io` prints the VM IP. Use this name as `<api-host>` below.

With a real domain later (config only, no code change):
1. Add an **A** record `api` -> the VM's IP. If the domain is on Cloudflare, set **Proxy status: DNS only (grey cloud)**: Caddy gets
   its own certificate and needs to see the real client.
2. Change `API_DOMAIN` in `.env.production` on the VM (step 5) and redeploy (`./deploy.sh $(sed -n 's/^API_TAG=//p' .deployed.env)`).
3. Change the `API_URL` variable in GitHub (step 4) and run the **Deploy** workflow again, so the website is rebuilt with it.
4. If the website also moves to the domain, change `WEB_ORIGIN` and the R2 CORS origin (step 3.4) to it.

## 3. R2 buckets, tokens and CORS (founder, Cloudflare account)

Use **two private buckets and two tokens**, so a leaked key for one cannot touch the other.

1. R2, create buckets `saathi-private` (photos, ID images) and `saathi-backups` (database copies). Leave "public access" off.
2. R2, Manage API tokens, create two tokens with permission **Object Read & Write**, each limited to **one bucket**
   (specify the bucket, not "all buckets"). Note each Access Key ID and Secret. The secret is shown once.
3. Note your account's S3 address: `https://<cloudflare-account-id>.r2.cloudflarestorage.com`.
4. CORS on **`saathi-private` only** (bucket Settings, CORS policy). The browser uploads photos and ID images straight to
   R2 with a presigned link, from the website's origin (GitHub Pages: the origin has no path):
   ```json
   [
     {
       "AllowedOrigins": ["https://atishayjain20.github.io"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   Use your real website origin (`https://<github-user>.github.io`), no path, no trailing slash.
5. **Required:** on `saathi-backups`, add an object lifecycle rule "delete objects after 7 days" (prefix `db/`). The Privacy
   Policy promises backups are kept for up to 7 days; the backup container deletes old copies itself, but if the VM is down
   it cannot, and this rule still does.

## 4. GitHub repository, Pages and secrets (founder, GitHub account)

1. Create a **public** repository (`saathi` gives the website address `https://<github-user>.github.io/saathi/`; any name works,
   the workflow reads it from the repository). Do not push yet.
2. **Before the first push**, Settings, Pages, Build and deployment, **Source: GitHub Actions**. (Or: `gh api -X POST repos/<owner>/<repo>/pages -f build_type=workflow`.)
   If you push first, the Pages job fails with "Get Pages site failed"; set the source and re-run the failed job.
3. Push this code to `main`:
   ```
   git remote add origin git@github.com:<owner>/saathi.git
   git push -u origin main
   ```
   The first push runs the Deploy workflow: CI, then the website. With no VM secrets yet, the API image and VM deploy jobs are
   **skipped** (grey), not failed. The website goes live but cannot reach the API ("Could not reach Saathi...") until step 7.
4. Settings, Secrets and variables, Actions. **Secrets** (add these when the VM exists; setting `VM_HOST` switches the API jobs on):

   | Secret | What it is |
   |---|---|
   | `VM_HOST` | the VM's public IP or `<api-host>` |
   | `VM_USER` | `ubuntu` |
   | `VM_SSH_KEY` | a private key made only for deployments (`ssh-keygen -t ed25519 -f deploy_key`); its `.pub` goes in the VM's `~/.ssh/authorized_keys` |
   | `VM_SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <VM_HOST>`, run from a network you trust. Pins the VM's identity |

   **Variable** (not secret):

   | Variable | Value |
   |---|---|
   | `API_URL` | `https://<api-host>`, no trailing slash (built into the website). Change it later and re-run **Deploy** |

   Set `VM_HOST` last, after the other three secrets, `.env.production` (step 5) and `API_URL`.
5. Settings, Environments, `production` (created by the first API deploy): under **Deployment branches and tags** choose
   **Selected branches** and allow only `main`. Optionally add the founders as **required reviewers**, so every API deploy waits for a click.
   The `github-pages` environment (created by the first website deploy) already allows `main` only.

No database or API secret is stored in GitHub. Those live only in `.env.production` on the VM. The repository is public, so never
commit a real `.env.production`, key or token (`.gitignore` already skips `.env`).

## 5. Prepare the VM (founder)

The pipeline copies the deploy files to `~/saathi` on every run (it never copies `.env.production`). If the first run from
step 4 has already happened, the files are there. If not, create the folder and copy them yourself
(`scp -r deploy/. ubuntu@<VM_HOST>:saathi/`). Then, on the VM:

```
cd ~/saathi
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```
Fill in every `CHANGE-ME`. The file explains each value. The important ones:

- `API_IMAGE` = `ghcr.io/<github-owner-in-lowercase>/saathi-api`
- `POSTGRES_PASSWORD`, `JWT_SECRET`, `PHONE_HASH_SECRET`: from `openssl rand -hex 32`.
  **Save `PHONE_HASH_SECRET` in your password manager. If it is ever lost or changed, banned phone numbers become unbanned.**
- `API_DOMAIN`: `<api-host>` (step 2), the same name as in the `API_URL` variable.
- `WEB_ORIGIN`: `https://<github-user>.github.io`, the website's origin: no path, no trailing slash. A wrong value shows in the
  browser as a CORS error and the website can neither log in nor chat.
- **Admin phones: `ADMIN_PHONES`** in this same file: comma-separated `+91` numbers. Whoever logs in with one of them is an admin.
  To change the list: edit the file, then redeploy the running version (`./deploy.sh $(sed -n 's/^API_TAG=//p' .deployed.env)`).
- `S3_*` = the `saathi-private` token, `BACKUP_S3_*` = the `saathi-backups` token.

A shortcut for the commands below (put it in `~/.bashrc`, then `source ~/.bashrc`). It works before the first deploy too:
```
dc() { (cd ~/saathi && touch .deployed.env && tag=$(sed -n 's/^API_TAG=//p' .deployed.env) && API_TAG="${tag:-none}" docker compose --env-file .env.production --env-file .deployed.env -f docker-compose.prod.yml "$@"); }
```

## 6. Website on GitHub Pages (founder)

Nothing to upload: the **Deploy** workflow builds `web/` and publishes it (Settings, Pages, Source: GitHub Actions, step 4.2).
The address is shown in the Pages settings and in the `pages` job: `https://<github-user>.github.io/<repository>/`.
To use your own domain later: Settings, Pages, Custom domain, then follow step 2 (the last item).

## 7. First deploy

1. Add the VM secrets and the `API_URL` variable (step 4), then GitHub, Actions, **Deploy**, Run workflow (or push to `main`).
   Watch: CI, build image, deploy API, website. The website is rebuilt each time, so it picks up `API_URL`.
2. The API step runs, on the VM: backup of the current database, `prisma migrate deploy`, start, health check.
   The first run also waits up to 3 minutes for Caddy to get the HTTPS certificate. A failed health check
   rolls back to the previous image automatically (on the very first deploy there is nothing to roll back to; fix and rerun).
3. **Until the MSG91 values are in `.env.production`** the API container stops at boot with `MSG91_AUTH_KEY` /
   `MSG91_OTP_TEMPLATE_ID` errors (section 0), so the health check fails, the Deploy workflow is red at the API step, and the
   website step is skipped (once the VM secrets exist, it only runs after a healthy API). Postgres, Caddy and the backup still start. Fill in the values
   and run the deploy again.

## 8. Verify

On the VM, from `~/saathi`:
```
dc ps                                    # postgres, api, backup: "healthy"; caddy: "Up"; migrate: exited (0)
curl -fsS https://<api-host>/health    # {"status":"ok"}
curl -sI https://<api-host>/health | grep -i strict-transport      # HSTS present
curl -sI -H 'Origin: https://<github-user>.github.io' https://<api-host>/health | grep -i access-control-allow-origin   # the same origin, no path
dc logs backup | tail                    # "uploaded db/saathi-....dump": the first backup ran at start
ss -ltn | grep -E ':5432|:3000'          # prints nothing: Postgres and the API are not open to the internet
```
Then open `https://<github-user>.github.io/<repository>/`, sign up, and upload a photo. Also ask a friend on a phone to sign up: that is the first real MSG91 SMS.

## 9. Go-live check: signed uploads on Cloudflare R2 (from the architecture doc, section 8)

Signed upload headers were only verified on local MinIO. Confirm on real R2 **before launch**, from `~/saathi` on the VM:
```
dc run --rm --no-deps -T api node - < r2-check.js
```
It uses the API's own storage code and your real settings. It uploads a 1 KB test file under `photos/r2-check/`, tries
three wrong uploads, and deletes the file. Every line must say `PASS` and the last line `ALL CHECKS PASSED`:

- CORS preflight from the website origin passes (if not: fix the CORS policy in step 3.4).
- A PUT with a different content type or size is rejected (403). If R2 accepts it, tell the developers: a user could then
  upload a file that is not the declared image.
- A PUT with the signed type and size works, and the signed view link returns the file.

It starts its own one-off container and does not start the API server, so it works before the MSG91 values exist.

## 10. Backups and the restore test

- A backup runs at start and every night at 20:30 UTC (02:00 India). It uploads `db/saathi-<time>.dump` to `saathi-backups`
  and deletes copies older than 7 days (the Privacy Policy says "up to 7 days"). A backup is also taken before every deploy.
- The backup container shows as **unhealthy** (`dc ps`) if no backup succeeded in the last 26 hours. Check `dc logs backup`.
  Setting up a free uptime monitor (for example UptimeRobot) on `https://<api-host>/health` is a good idea; it does not see a failed backup, so also look at `dc ps` once a week.
- **Restore test (do it once before launch, and again after any change to backups):**
  ```
  ./restore.sh                 # latest backup into a scratch database, prints row counts (restored | live), drops it
  dc run --rm backup list      # what is stored
  ```
  It must end with `RESTORE TEST PASSED`. The scratch database never touches the live one.
- **Real restore** (disaster only; replaces the live database): `./restore.sh --live latest` (or a name from `list`). It asks you
  to type `RESTORE`, takes a safety backup first (it becomes the newest copy in R2; if the restore was a mistake, restore that one by name), stops the API, restores, starts everything. Afterwards, delete again
  any account that was deleted after that backup (the privacy promise).
  If a live restore fails partway, the database may be half-loaded: run `./restore.sh --live <safety key>` (the safety backup it printed, or the newest copy in `dc run --rm backup list`, unless a backup ran since then) to get back to the state before.

## 11. Rollback

| Situation | What to do |
|---|---|
| Deploy health check fails | Automatic. `deploy.sh` puts the previous image back, the workflow shows red. Read the log. |
| A bad release got through | On the VM: `./deploy.sh <previous-sha>` (the old tag is in the Actions run list, or `docker images`). The image must still exist on the VM or in GHCR (then log in to GHCR first). Or revert the commit on `main`: the pipeline redeploys. |
| A bad database migration | The image rollback does **not** undo a migration. Keep migrations additive (add columns and tables, remove old ones in a later release). If data is damaged: `./restore.sh --live latest` (the backup taken just before the deploy is the newest). |
| Website | Revert the commit on `main`: the pipeline republishes. Or Actions, an earlier green **Deploy** run, **Re-run** only the `pages` job (it rebuilds that commit). Never "Re-run all jobs": that would also redeploy that run's old API image onto the current database. |
| Stop everything | `dc down` (keeps data; `dc down -v` deletes the database, never do that without a backup). |

Clean old images now and then: `docker image prune -a --filter until=720h`.

## What was tested locally, and how

`deploy/test/smoke.sh` runs the whole stack on throwaway values: a local image registry, the real `api/Dockerfile`, the real
compose file with a throwaway MinIO standing in for R2, `localhost` as the "domain" (Caddy makes its own test certificate, so
`curl -k`), and ports 18080/18443. It deploys a good release, checks health, headers, one OTP request, a Socket.IO
WebSocket through Caddy, the backup and restore test, the R2 check (against MinIO), and the 7-day deletion, then deploys a
deliberately broken release to prove the automatic rollback, and tears everything down. It does not touch the dev compose
project or any real cloud account.

## Not covered (known limits)

- The MSG91 sender was written from MSG91's published API description and tested with mocks only; it has not sent a real SMS yet (section 0).
- The image is built for arm64 only; it will not run on an x86 VM unless the workflow's `platforms` is changed.
- One VM, one database: 99.5% uptime depends on the VM staying up. A restore from backup takes minutes, but anything after the last backup (up to 24 hours) is lost.
- Rejected or never-attached uploads stay in R2 until a cleanup job exists (architecture doc, section 8).
- GitHub Actions are pinned to major versions, not commit hashes.
- **Website security headers.** GitHub Pages cannot send custom response headers. The website's Content-Security-Policy is set
  with a `<meta>` tag instead (`web/vite.config.ts`), which browsers apply except for these parts, now lost:
  `frame-ancestors` (anyone can embed the site in a frame: clickjacking), `X-Frame-Options`, `report-uri` / `report-to` /
  `sandbox` (ignored in a meta tag), `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` and
  other `Cross-Origin-*` headers, and `Strict-Transport-Security` (a check of a `github.io` site on 2026-12-13 showed none of these
  headers sent; keep Settings, Pages, **Enforce HTTPS** on).
  `Referrer-Policy` is kept through a `<meta name="referrer">` tag. The API's own headers (Caddy, helmet) are unchanged.
  Moving the website behind a host or CDN that sets headers (for example a custom domain on Cloudflare) restores them.
- **Shared website origin.** Every Pages site of one GitHub account shares the origin `https://<github-user>.github.io`, and the
  login (refresh) token sits in that origin's localStorage. Do not publish other sites under the same account's `github.io`
  unless you trust all of their code; a custom domain for the website removes this.
- A deep link opened for the first time (before the service worker is installed) is answered by GitHub with HTTP 404 and the
  `404.html` copy of the app, which then shows the right page. Users see a normal page; search engines would see a 404.
- The website's CSP allows R2 photo links only on `*.r2.cloudflarestorage.com`; a custom R2 domain needs `web/vite.config.ts` updated.

## Temporary: Render + Neon trial

A free trial of the API without the Oracle VM. The Oracle steps above stay the real plan. Founder steps:

1. Neon: create a project in **Singapore**; copy the **direct** connection string (not the pooler one: Prisma migrations need it).
2. Backblaze B2 (R2 needs a card; B2 does not): one **private** bucket; an application key limited to it (read and write);
   bucket CORS that allows browser uploads (the web console's CORS screen may allow downloads only, so set it with the B2 CLI):
   `b2 bucket update --cors-rules '[{"corsRuleName":"saathiWeb","allowedOrigins":["https://atishayjain20.github.io"],"allowedOperations":["s3_get","s3_head","s3_put"],"allowedHeaders":["content-type"],"exposeHeaders":["etag"],"maxAgeSeconds":3600}]' <bucket> allPrivate`
3. Render: New, Blueprint, pick this repository (`render.yaml`). Paste the values it asks for: `DATABASE_URL`, `JWT_SECRET`, `PHONE_HASH_SECRET`
   (both from `openssl rand -hex 32`), `ADMIN_PHONES`, and the five `S3_*` values (`S3_ENDPOINT` is `https://s3.<region>.backblazeb2.com`, `S3_REGION` is that region).
4. GitHub, Settings, Variables: set `API_URL` to the `https://saathi-api-<id>.onrender.com` address, then re-run the **Deploy** workflow.

Real SMS on the trial: since 2026-12-26 `render.yaml` uses `SMS_PROVIDER=msg91widget` (the OTP widget from section 0, "No business registered").
`MSG91_AUTH_KEY` and `MSG91_WIDGET_ID` are `sync: false`, typed in the Render dashboard. The MSG91 auth key has IP security off, because Render's
free plan sends from shared IP ranges that MSG91 cannot whitelist; the widget's monthly spending limit caps the cost of a leaked key.
The widget's Country Wise Restriction must allow **Singapore** as well as India: MSG91 checks the country of the calling server
(Render Singapore), not the phone number, and answers `403 Invalid request` otherwise. The API itself still accepts only +91 numbers.
To go back to codes in the logs, set `SMS_PROVIDER` to `console` (dashboard and `render.yaml`).

The free service sleeps after 15 minutes idle and the first request takes about a minute.

Moving to Oracle later: `pg_dump` from Neon, restore on the VM, and keep the same `PHONE_HASH_SECRET` and `JWT_SECRET`.

## Android app (Capacitor)

The same React app, wrapped as an Android app in `web/android/` with [Capacitor](https://capacitorjs.com). It talks to the Render API and
needs no API change: `web/capacitor.config.ts` makes the app's WebView use the origin `https://atishayjain20.github.io`, the one the API's
CORS and socket.io already allow (`WEB_ORIGIN`). If the website moves to another address, change `server.hostname` there and `WEB_ORIGIN` together.

Build a debug APK (needs JDK 21, Node 24 and the Android SDK; `ANDROID_HOME` pointing at it):

```
cd web
npm ci
npm run build:android          # app build (base "/", API from web/.env.android, no service worker) and cap sync
cd android && JAVA_HOME=<jdk-21 home> ./gradlew assembleDebug
```

The APK lands at `web/android/app/build/outputs/apk/debug/app-debug.apk`; copy it to a phone and open it (allow installs from that source).
It is debug-signed only. For the Play Store, build a signed release bundle as described next.
`npm run build` (the website build for GitHub Pages) is unchanged. To change the API the app calls, edit `VITE_API_URL` in `web/.env.android`.
Re-run `npm run build:android` after every web change; the app bundles the web files, so it does not update itself.

### Push notifications

Push is off until these values are set; the API boots without them and the app hides all push UI.

Web and PWA:
1. From `api/`: `npx web-push generate-vapid-keys --json`. Keep both values in your password manager.
2. Render, `saathi-api`, Environment: add `VAPID_PUBLIC_KEY` (the `publicKey` value) and `VAPID_PRIVATE_KEY` (the `privateKey` value). Also add `VAPID_SUBJECT` = the site URL (`https://atishayjain20.github.io/saathi/`). `render.yaml` lists it, but a service created before render.yaml had VAPID_SUBJECT does not get it, and the API refuses to start with the keys but no subject. On the VM set it too. Never change the private key later: every browser would have to turn push on again.

Android app (Firebase Cloud Messaging):
1. https://console.firebase.google.com, Add project "Saathi" (Google Analytics off).
2. Add app, Android, package `com.saathi.app`, download `google-services.json` and put it at `web/android/app/google-services.json`. It is gitignored; release builds fail without it.
3. Server key: Google Cloud console for the same project, IAM & Admin, Service accounts, create `saathi-push` with only the role "Firebase Cloud Messaging API Admin", then Keys, Add key, JSON. Check that Firebase Project settings, Cloud Messaging shows "Firebase Cloud Messaging API (V1): Enabled".
4. `jq -c . saathi-push-key.json` and paste the one line into Render as `FCM_SERVICE_ACCOUNT_JSON`. (In `deploy/.env.production`, wrap it in single quotes.) Keep the file in your password manager and delete the download.

Turn off fast: remove these variables in Render (both VAPID keys together). Nothing else changes; subscriptions wait until it is turned back on.

### Play Store upload (signed .aab)

1. Create the upload keystore once. `keytool` asks for the passwords at the prompt; never put them on the command line:
   ```
   cd web/android
   <jdk-21 home>/bin/keytool -genkeypair -v -keystore upload-keystore.jks -alias <key-alias> -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Write `web/android/keystore.properties` (gitignored, as is `*.jks`). Without this file, release builds stay unsigned:
   ```
   storeFile=upload-keystore.jks
   storePassword=<keystore password>
   keyAlias=<key-alias>
   keyPassword=<key password>
   ```
3. Build the web app, then the bundle: `npm run build:android` in `web/`, then `cd android && JAVA_HOME=<jdk-21 home> ./gradlew bundleRelease`.
   The file lands at `web/android/app/build/outputs/bundle/release/app-release.aab`. Upload it in Play Console.
4. Back up `upload-keystore.jks` and both passwords in at least two safe places (a password manager plus an offline copy). If you lose them you cannot sign
   updates; with Play App Signing you can ask Google to reset the upload key, but that is slow.
5. Every upload needs a higher `versionCode` in `web/android/app/build.gradle` than the last one (`versionName` is the label users see).
