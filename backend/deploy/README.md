> **Status (2026-11-27):** the production backend now runs on the Vercel project
> `lexio-backend` (Root Directory `backend/`), served at https://api.lexio.studio
> and deployed by the `deploy-backend` job in `.github/workflows/deploy-production.yml`.
> The Oracle VM instructions below are historical and kept only for reference: the VM is
> retired, `fetch-secrets.sh` and the OCI Vault flow were removed, and the VM is **not** a
> working rollback (its TLS certificate is a Cloudflare Origin cert from 2026-11-06, the
> deploy key is rejected, and `/health` no longer answers). To roll back, redeploy a
> previous deployment of the `lexio-backend` project in Vercel
> (`vercel rollback` or Deployments > Promote). Current architecture and operations:
> root `CLAUDE.md` (Deployment section) and `ops/README.md`.

# Lexio Backend — Oracle VM Deployment Guide

**VM**: `ubuntu@79.72.81.249` | **Region**: `uk-london-1`
**API**: `https://api.lexio.studio`

---

## Architecture

```
Internet → OCI VCN (ports 80, 443) → Nginx (TLS) → Docker: FastAPI :8000
                                                   → Docker: Redis :6379
Secrets: OCI Vault (Alexia) → fetched at boot via instance principal
```

---

## First-Time Setup

### 1. OCI Vault (secrets)

Vault: `Alexia` (`ocid1.vault.oc1.uk-london-1.ervdbbhiaachi...`)
Master key: `lexio-master-key`
Secrets stored:
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_JWKS_URL`
- `DEEPSEEK_API_KEY`

Dynamic group `lexio-vm-group` grants the VM instance principal access.
Policy `lexio-vault-policy` allows reading secret bundles.

### 2. Nginx + TLS

```bash
sudo cp deploy/nginx/lexio-api.conf /etc/nginx/sites-available/lexio-api
sudo ln -sf /etc/nginx/sites-available/lexio-api /etc/nginx/sites-enabled/lexio-api
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.lexio.studio --non-interactive --agree-tos --email sibimenon@icloud.com
```

OCI VCN Security List ingress rules required:

| Protocol | Port | Source    |
|----------|------|-----------|
| TCP      | 80   | 0.0.0.0/0 |
| TCP      | 443  | 0.0.0.0/0 |

### 3. OCI CLI on VM

```bash
curl -L https://raw.githubusercontent.com/oracle/oci-cli/master/scripts/install/install.sh | bash -s -- --accept-all-defaults
```

### 4. Systemd secret-fetch service

Runs `fetch-secrets.sh` before Docker on every boot, writes `.env`, then deletes it after Docker starts.

```bash
sudo systemctl enable lexio-secrets.service
```

---

## Deploy / Update

```bash
# From local machine — sync code and rebuild
rsync -az --exclude='__pycache__' --exclude='*.pyc' --exclude='.env' --exclude='tests/' \
  backend/ ubuntu@79.72.81.249:/home/ubuntu/lexio-backend/

ssh ubuntu@79.72.81.249 "bash /home/ubuntu/lexio-backend/fetch-secrets.sh && \
  sudo docker compose -f /home/ubuntu/lexio-backend/docker-compose.yml up -d --build"
```

---

## ARQ Worker

```bash
ssh ubuntu@79.72.81.249
cd /home/ubuntu/lexio-backend
sudo docker compose run --rm api arq app.jobs.worker_settings.WorkerSettings
```

For production, run as a second Docker service or systemd unit.

---

## Environment Variables

Secrets are pulled from OCI Vault at boot. Non-secret vars are hardcoded in `fetch-secrets.sh`:

| Variable | Source |
|---|---|
| `SUPABASE_URL` | hardcoded |
| `SUPABASE_SERVICE_ROLE_KEY` | OCI Vault |
| `SUPABASE_JWKS_URL` | OCI Vault |
| `REDIS_URL` | hardcoded (`redis://redis:6379/0`) |
| `DEEPSEEK_API_KEY` | OCI Vault |
| `DEEPEVAL_JUDGE_MODEL` | hardcoded (`deepseek-chat`), override in `.env` if needed |
| `ENVIRONMENT` | hardcoded (`production`) |

## Evaluation

Evaluation runs via a custom PAE (Prompt-Aware Evaluation) pipeline that calls the DeepSeek API directly. No local model is required. `DEEPSEEK_API_KEY` is stored in OCI Vault (`Alexia`) and fetched at boot via instance principal. The judge model defaults to `deepseek-chat` and can be overridden in `.env`.

---

## Rollback

```bash
ssh ubuntu@79.72.81.249
sudo docker compose -f /home/ubuntu/lexio-backend/docker-compose.yml down
# redeploy previous version via rsync + up -d --build
```

---

## Health Check

```bash
curl https://api.lexio.studio/health
# → {"status":"ok","service":"lexio-backend"}
```
