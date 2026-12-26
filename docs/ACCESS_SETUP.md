# Cloudflare Access setup (admin sign-in)

Not applied yet: these steps change production settings and wait for approval.

The admin is protected twice:

1. **Cloudflare Access** signs you in and blocks everyone else before a request reaches the site.
2. **The site's own code** re-verifies every request to `/admin` and `/api/admin/*`. It checks the Access token's signature, issuer, audience, expiry and email. If Access were ever misconfigured, the admin would still refuse anyone not on the allow-list.

## 1. Create the Zero Trust team (once)

1. In the Cloudflare dashboard, open **Zero Trust**. The Free plan covers up to 50 users.
2. Choose a team name, for example `jeetthakur`. Your team domain becomes `https://jeetthakur.cloudflareaccess.com`.
3. Under **Settings → Authentication → Login methods**, keep **One-time PIN**, which sends a code by email. Google sign-in can be added later if you prefer it.

## 2. Create the Access application

**Access → Applications → Add an application → Self-hosted**

| Setting | Value |
|---|---|
| Name | Portfolio admin |
| Session duration | 24 hours |
| Destination 1 | `jeetthakur.co.in` path `admin` |
| Destination 2 | `jeetthakur.co.in` path `api/admin` |
| Destination 3 | `<project>.pages.dev` path `admin` |
| Destination 4 | `<project>.pages.dev` path `api/admin` |
| Destination 5 | `*.<project>.pages.dev` path `admin` (preview deployments) |
| Destination 6 | `*.<project>.pages.dev` path `api/admin` |

Replace `<project>` with the Pages project name shown in **Workers & Pages**.

**Policy:** action **Allow**, include **Emails** → your admin email address only. Do not use "Everyone" or an email domain rule.

After saving, open the application's **Overview** and copy the **Application Audience (AUD) tag**.

## 3. Pages environment variables

**Workers & Pages → (project) → Settings → Variables and Secrets**. Add the following for both **Production** and **Preview**:

| Name | Type | Value |
|---|---|---|
| `CF_ACCESS_TEAM_DOMAIN` | Text | `https://<team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Secret | the AUD tag from step 2 |
| `ADMIN_EMAILS` | Secret | your admin email (comma-separate if more than one) |
| `IP_HASH_SALT` | Secret | a random value, e.g. from `openssl rand -hex 32` |
| `SITE_ORIGIN` | Text | `https://jeetthakur.co.in` |

**Never set `ENVIRONMENT=development` or `DEV_ACCESS_JWKS` in Cloudflare.** Those variables exist only for local tests, and the code ignores them unless the request is to `localhost`.

If any required variable is missing, the admin refuses all requests. It never falls back to open access.

## 4. Verify after deployment

1. Open `https://jeetthakur.co.in/admin` in a private window. The Access sign-in page should appear.
2. Sign in with your email and the one-time PIN. The admin should load.
3. Sign in with a different email. Access should refuse it.
4. `curl -i https://jeetthakur.co.in/api/admin/me` without signing in should return an Access redirect or 403, never data.
5. `https://jeetthakur.co.in/` and the case-study pages must still load without any sign-in.

## Local testing

`node scripts/test-stage4.mjs` runs the security suite against the real Workers runtime with a locally generated signing key. It needs no Cloudflare account or network access.
