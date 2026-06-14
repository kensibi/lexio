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

1. Project → **Settings → Domains**
2. Add `lexio.studio` and `www.lexio.studio`
3. Vercel verifies DNS automatically (up to 48h propagation)

---

## app.lexio.studio → Supabase (app + auth)

### Squarespace DNS records

| Type | Host | Value |
|------|------|-------|
| `CNAME` | `app` | `<project-ref>.supabase.co` |

Add the TXT record Supabase provides for ownership verification:

| Type | Host | Value |
|------|------|-------|
| `TXT` | `_vercel` | *(provided by Supabase during custom domain setup)* |

### Supabase setup

1. **Project Settings → Custom Domains** → enter `app.lexio.studio` → copy the verification TXT record and add it to Squarespace DNS
2. **Project Settings → Authentication → URL Configuration**
   - Set **Site URL** to `https://app.lexio.studio`
   - Add `https://app.lexio.studio/**` to **Redirect URLs**
