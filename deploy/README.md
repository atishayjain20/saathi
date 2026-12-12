# Going live: Oracle VM + Cloudflare

This is the founders' checklist. Everything else (Docker, Caddy, backups, CI/CD) is already in this repository.
Each step says who does it and how to check it worked. Do the steps in order.

```
Phone browser
  |-- https://<domain>         Cloudflare Pages   (the website)
  |-- https://api.<domain>     Oracle VM: Caddy -> API -> Postgres   (+ nightly backup)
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
2. **Domain names.** This guide uses `example.com`. Pick one website address (for example `saathi.example`) and use it
   everywhere exactly the same: `WEB_ORIGIN` allows one origin only.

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

## 2. DNS on Cloudflare (founder, Cloudflare account)

1. Add your domain to Cloudflare and point the registrar's nameservers to Cloudflare.
2. DNS record: **A** `api` -> the VM's public IP. **Proxy status: DNS only (grey cloud).** Caddy gets its own Let's Encrypt
   certificate and needs to see the real client; do not turn the orange proxy on for this record.
3. The website record is created in step 6 (Pages custom domain).
4. Check: `dig +short api.example.com` prints the VM IP.

## 3. R2 buckets, tokens and CORS (founder, Cloudflare account)

Use **two private buckets and two tokens**, so a leaked key for one cannot touch the other.

1. R2, create buckets `saathi-private` (photos, ID images) and `saathi-backups` (database copies). Leave "public access" off.
2. R2, Manage API tokens, create two tokens with permission **Object Read & Write**, each limited to **one bucket**
   (specify the bucket, not "all buckets"). Note each Access Key ID and Secret. The secret is shown once.
3. Note your account's S3 address: `https://<cloudflare-account-id>.r2.cloudflarestorage.com`.
4. CORS on **`saathi-private` only** (bucket Settings, CORS policy). The browser uploads photos and ID images straight to
   R2 with a presigned link, from the website's origin:
   ```json
   [
     {
       "AllowedOrigins": ["https://saathi.example"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   Use your real website origin, no trailing slash.
5. **Required:** on `saathi-backups`, add an object lifecycle rule "delete objects after 7 days" (prefix `db/`). The Privacy
   Policy promises backups are kept for up to 7 days; the backup container deletes old copies itself, but if the VM is down
   it cannot, and this rule still does.

## 4. GitHub repository and secrets (founder, GitHub account)

1. Create a **private** repository and push this code to `main`:
   ```
   git remote add origin git@github.com:<owner>/saathi.git
   git push -u origin main
   ```
   The first push starts the Deploy workflow. It fails at the VM step until steps 5 and 6 are done. That is fine.
2. Settings, Secrets and variables, Actions. **Secrets:**

   | Secret | What it is |
   |---|---|
   | `VM_HOST` | the VM's public IP or `api.<domain>` |
   | `VM_USER` | `ubuntu` |
   | `VM_SSH_KEY` | a private key made only for deployments (`ssh-keygen -t ed25519 -f deploy_key`); its `.pub` goes in the VM's `~/.ssh/authorized_keys` |
   | `VM_SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <VM_HOST>`, run from a network you trust. Pins the VM's identity |
   | `CLOUDFLARE_API_TOKEN` | Cloudflare token with **Account > Cloudflare Pages > Edit** only |
   | `CLOUDFLARE_ACCOUNT_ID` | the account ID (Cloudflare dashboard, right sidebar) |

   **Variables** (not secret):

   | Variable | Value |
   |---|---|
   | `API_URL` | `https://api.<domain>` (built into the website) |
   | `CF_PAGES_PROJECT` | `saathi` (the Pages project name from step 6) |
3. Settings, Environments, `production`: under **Deployment branches and tags** choose **Selected branches** and allow only `main`.
   Optionally also add the founders as **required reviewers**, so every deploy waits for a click.

No database or API secret is stored in GitHub. Those live only in `.env.production` on the VM.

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
- `WEB_ORIGIN`: the website address, `https://...`, no trailing slash.
- **Admin phones: `ADMIN_PHONES`** in this same file: comma-separated `+91` numbers. Whoever logs in with one of them is an admin.
  To change the list: edit the file, then redeploy the running version (`./deploy.sh $(sed -n 's/^API_TAG=//p' .deployed.env)`).
- `S3_*` = the `saathi-private` token, `BACKUP_S3_*` = the `saathi-backups` token.

A shortcut for the commands below (put it in `~/.bashrc`, then `source ~/.bashrc`). It works before the first deploy too:
```
dc() { (cd ~/saathi && touch .deployed.env && tag=$(sed -n 's/^API_TAG=//p' .deployed.env) && API_TAG="${tag:-none}" docker compose --env-file .env.production --env-file .deployed.env -f docker-compose.prod.yml "$@"); }
```

## 6. Website on Cloudflare Pages (founder)

1. Cloudflare, Workers & Pages, Create, Pages, **Direct Upload**, project name `saathi` (same as `CF_PAGES_PROJECT`).
   Upload any small file to create it; the pipeline replaces it.
2. Project, Custom domains, add `saathi.example` (your website origin). Cloudflare creates the DNS record.
3. Make the other form (`www.` or the bare domain) redirect to the one you chose (Cloudflare, Rules, Redirect Rules).
   `WEB_ORIGIN` allows one origin only; the `*.pages.dev` preview address cannot call the API.

## 7. First deploy

1. GitHub, Actions, **Deploy**, Run workflow (or push to `main`). Watch: CI, build image, deploy API, deploy website.
2. The API step runs, on the VM: backup of the current database, `prisma migrate deploy`, start, health check.
   The first run also waits up to 3 minutes for Caddy to get the HTTPS certificate. A failed health check
   rolls back to the previous image automatically (on the very first deploy there is nothing to roll back to; fix and rerun).
3. **Until the MSG91 values are in `.env.production`** the API container stops at boot with `MSG91_AUTH_KEY` /
   `MSG91_OTP_TEMPLATE_ID` errors (section 0), so the health check fails, the Deploy workflow is red at the API step, and the
   website step is skipped (it only runs after a healthy API). Postgres, Caddy and the backup still start. Fill in the values
   and run the deploy again.

## 8. Verify

On the VM, from `~/saathi`:
```
dc ps                                    # postgres, api, backup: "healthy"; caddy: "Up"; migrate: exited (0)
curl -fsS https://api.<domain>/health    # {"status":"ok"}
curl -sI https://api.<domain>/health | grep -i strict-transport      # HSTS present
dc logs backup | tail                    # "uploaded db/saathi-....dump": the first backup ran at start
ss -ltn | grep -E ':5432|:3000'          # prints nothing: Postgres and the API are not open to the internet
```
Then open `https://saathi.example`, sign up, and upload a photo. Also ask a friend on a phone to sign up: that is the first real MSG91 SMS.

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
  Setting up a free uptime monitor (for example UptimeRobot) on `https://api.<domain>/health` is a good idea; it does not see a failed backup, so also look at `dc ps` once a week.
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
| Website | Cloudflare, Workers & Pages, `saathi`, Deployments, pick the previous one, **Rollback**. Or revert the commit. |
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
