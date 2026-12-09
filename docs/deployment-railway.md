# Deployment (Railway)

Dashboardy’s production host is Railway. One public Node service serves the site, the REST API, MCP, and `/llms.txt`. A private worker runs Filevora. Postgres, Redis, and an S3-compatible bucket are managed by Railway.

Local development stays on [docker-compose.yml](../docker-compose.yml). Railway does not run that file.

## Commands

From the repo root, with the Railway CLI logged in (`railway login`) and this directory linked to the Dashboardy project (`railway link`):

| Command          | What it does                                                            |
| ---------------- | ----------------------------------------------------------------------- |
| `pnpm deploy`    | Idempotent provision, variable sync, and deploy of web and worker       |
| `pnpm wake`      | Restore one replica of web and worker                                   |
| `pnpm hibernate` | Stop web and worker. Postgres, Redis, and the bucket stay               |
| `pnpm dns`       | Print the CNAME and `_railway-verify` TXT records for the custom domain |

`pnpm deploy` reads secrets from **`.env.prod`** (not committed) and writes them to Railway variables. It does not print secret values. Build Filevora first so the script can vendor it:

```bash
cd ../Filevora
pnpm install
pnpm --filter filevora build
```

The script copies that package into `vendor/filevora` for the upload, then deletes the copy. `railway up` never has to see `file:../Filevora`.

## `.env.prod`

```bash
PUBLIC_BASE_URL=https://dashboardy.example.com
FILEVORA_SIGNING_SECRET=replace-with-a-long-random-string
FILEVORA_GEMINI_API_KEY=replace-with-a-google-ai-studio-key
FILEVORA_DESCRIBE_ASSETS=true
RATE_LIMIT_CREATE_PER_HOUR=30
```

`FILEVORA_SIGNING_SECRET` and `FILEVORA_GEMINI_API_KEY` are required. `PUBLIC_BASE_URL` is the origin agents see in `publicUrl` and `editUrl`. Leave it unset until the custom domain exists, and the temporary `*.up.railway.app` URL is used. Do not put local Postgres, Redis, or MinIO URLs in this file. The deploy script sets `DATABASE_URL`, `FILEVORA_DATABASE_URL`, `REDIS_URL`, and the bucket credentials from Railway.

## Topology

| Service  | Image        | Start                                                            | Public                                     |
| -------- | ------------ | ---------------------------------------------------------------- | ------------------------------------------ |
| web      | `Dockerfile` | `pnpm exec filevora migrate && node dist/server/server/index.js` | custom domain and a `*.up.railway.app` URL |
| worker   | same image   | `pnpm exec filevora worker`                                      | no                                         |
| Postgres | managed      | Railway Postgres                                                 | private                                    |
| Redis    | managed      | Railway Redis                                                    | private                                    |
| Bucket   | managed      | `dashboardy-assets`                                              | private                                    |

The web health check is `/api/health`. The process listens on Railway’s `PORT`. HTML responses send `Referrer-Policy: no-referrer` so an edit token in the query string is not sent to remote image or video hosts.

## DNS

`pnpm deploy` and `pnpm dns` print the records Railway wants. Add them at the DNS host for the domain in `PUBLIC_BASE_URL`:

| Type  | Name                     | Value                                        |
| ----- | ------------------------ | -------------------------------------------- |
| CNAME | the host                 | the `*.up.railway.app` target Railway prints |
| TXT   | `_railway-verify.<host>` | the `railway-verify=…` token Railway prints  |

Until the CNAME exists, use the `*.up.railway.app` URL from `railway domain list --service web`.

## Cost

`pnpm hibernate` stops the web and worker deployments. You still pay for Postgres, Redis, and stored bucket bytes. `pnpm wake` starts one replica of each compute service again.

Set a workspace usage limit:

```bash
railway usage limit set --target workspace --soft 15 --hard 40
```

## Files

- [infra/railway/services.json](../infra/railway/services.json) — service map
- [scripts/deploy/railway.mjs](../scripts/deploy/railway.mjs) — deploy, wake, hibernate, dns
- [Dockerfile](../Dockerfile) — web and worker image
