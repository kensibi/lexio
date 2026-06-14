# DNS Configuration

**Domain registrar:** Squarespace Domains  
**Root domain:** lexio.studio

---

## lexio.studio → Vercel (marketing site)

### Squarespace DNS records

| Type | Host | Value |
|------|------|-------|
| `A` | `@` | `76.76.21.21` |
| `CNAME` | `www` | `cname.vercel-dns.com` |

### Vercel setup

- Project name: `lexio` (team: `skenthottils-projects`)
- Domain `lexio.studio` assigned via: `vercel domains add lexio.studio lexio --scope skenthottils-projects`
- Vercel verifies DNS automatically (up to 48h propagation)

---

## app.lexio.studio → Supabase (app + auth)

### Squarespace DNS records

| Type | Host | Value |
|------|------|-------|
| `CNAME` | `app` | `onrhakwmnrvaushraxfv.supabase.co` |

Add the TXT record Supabase provides for SSL verification:

| Type | Host | Value |
|------|------|-------|
| `TXT` | `_acme-challenge.app` | `vtej36HAepilSP5hDQvjPBXUTzDXcqSoH7-ZuUQsbiA` |

> Squarespace strips the root domain automatically — use `_acme-challenge.app`, not the full `_acme-challenge.app.lexio.studio`.

### Supabase setup

1. **Project Settings → Custom Domains** → enter `app.lexio.studio` → copy the verification TXT record and add it to Squarespace DNS
2. **Project Settings → Authentication → URL Configuration**
   - Set **Site URL** to `https://app.lexio.studio`
   - Add `https://app.lexio.studio/**` to **Redirect URLs**
