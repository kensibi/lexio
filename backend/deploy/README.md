# backend/deploy (historical)

This folder holds the nginx and certbot files used when the backend ran on an Oracle Cloud VM. **That VM is retired and nothing here is used in production.** The VM is not a rollback target (it no longer answers `/health`).

The backend now runs on Vercel:

- Project `lexio-backend` (Root Directory `backend/`, region `dub1`), served at https://api.lexio.studio.
- Deployed by the `deploy-backend` job in `.github/workflows/deploy-production.yml` on every merge to `main`.
- To roll back, redeploy a previous deployment of that project (`vercel rollback`, or Deployments → Promote in the Vercel dashboard).

Current architecture and operations: [`../../docs/architecture.md`](../../docs/architecture.md) and [`../../docs/operations.md`](../../docs/operations.md). The files in this folder can be deleted.
