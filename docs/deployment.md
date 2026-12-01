# FleetKM Deployment, Supabase Switch & Operations Guide (Version 1)

This guide covers environment variables, switching from Cloud SQL to **Supabase** (PostgreSQL + Private Storage), database migrations, creating the first admin, encrypted backups & restore testing, and rollback procedures.

---

## 1. Environment Variables

Copy `.env.example` to `.env` for local runs or configure these values as Cloud Run / hosting secrets. **Never commit `.env`, service-role keys, or backup files to Git.**

| Variable | Required For | Purpose |
| --- | --- | --- |
| `APP_URL` | All deployments | Public app origin used in printed QR labels and OAuth links |
| `DATABASE_URL` | Supabase PostgreSQL | Supabase Postgres connection string (Transaction or Session pooler URI; TLS enabled automatically) |
| `ADMIN_DATABASE_URL` | Supabase migrations | Direct Postgres connection string (port `5432`) for `drizzle-kit push` and `npm run supabase:setup` |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Cloud SQL fallback | Used automatically when `DATABASE_URL` is unset |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Cloud SQL migrations | Admin role for schema push / RLS setup on Cloud SQL |
| `SUPABASE_URL` | Private photo storage | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Private photo storage & backups | Server-only service role key (never expose in `VITE_*` client env vars) |
| `SUPABASE_STORAGE_BUCKET` | Private photo storage | Private bucket name (default: `odometer-photos`, `public = false`) |
| `SUPABASE_BACKUP_BUCKET` | Encrypted backup uploads | Optional private Supabase Storage bucket for `.fleetkm.enc` archives |
| `PHOTO_SIGNING_SECRET` | Local photo fallback | 32+ char random secret when not using Supabase Storage |
| `BACKUP_ENCRYPTION_KEY` | Encrypted backups | Passphrase (min 16 chars, recommended 32+ random bytes) for AES-256-GCM backup encryption |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME` | First-run CLI admin | Credentials for `npm run seed:admin` |
| `TEST_DATABASE_URL` or `TEST_SQL_*` | Tests & restore checks | Isolated test database whose name contains `test` and never matches production |

Generate strong secrets locally with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 2. Switching the Database & Storage to Supabase

FleetKM supports both Cloud SQL and Supabase PostgreSQL out of the box. When `DATABASE_URL` is present, FleetKM automatically switches to Supabase PostgreSQL with TLS enabled.

### Step 2.1 — Create the Supabase Project & Tighten Access
1. Create a new Supabase project and note:
   - **Direct Connection String** (port `5432`) -> `ADMIN_DATABASE_URL`
   - **Pooler Connection String** (Transaction or Session mode) -> `DATABASE_URL`
   - **Project URL** -> `SUPABASE_URL`
   - **Service Role Key** (Project Settings → API) -> `SUPABASE_SERVICE_ROLE_KEY`
2. Set `SUPABASE_STORAGE_BUCKET="odometer-photos"` (and optionally `SUPABASE_BACKUP_BUCKET="fleetkm-backups"`).
3. In the Supabase Dashboard under **Settings → API (Data API)**:
   - Disable the **Data API** (`Enable Data API = OFF`) so tables are never exposed over PostgREST, **or** verify RLS stays enabled after running `npm run supabase:setup` below.

### Step 2.2 — Push Schema, Apply RLS Lockdown, and Create Private Buckets
With `ADMIN_DATABASE_URL` / `DATABASE_URL` and `SUPABASE_*` set in your environment:
```bash
npm run db:push
npm run supabase:setup
```
`npm run supabase:setup` executes `drizzle/0001_enable_rls.sql` (enabling Row-Level Security and revoking/denying `anon` and `authenticated` access on all 7 tables) and creates/verifies the private (`public = false`) Supabase Storage buckets.

### Step 2.3 — Migrate Existing Data from Cloud SQL to Supabase (Optional)
If migrating an existing Cloud SQL database and local photos to Supabase:
1. Temporarily point `.env` to Cloud SQL (`SQL_*`, with `DATABASE_URL` unset) and `BACKUP_ENCRYPTION_KEY` set:
   ```bash
   npm run backup
   ```
2. Switch `.env` to your Supabase `DATABASE_URL` and `SUPABASE_*` variables, push schema + RLS (`npm run db:push && npm run supabase:setup`), and restore into an isolated test database first (`npm run backup:restore-test`) to verify before importing into your target Supabase DB.
3. Upload local photos from `storage/private-photos/odometer/...` to your private `odometer-photos` Supabase bucket if moving existing trips with photos.

---

## 3. Migrations & First Administrator Setup

### Migrations
```bash
npm run db:push
npm run supabase:setup
```
If deploying via CI/CD, run both commands before rolling out the new server revision.

### First Administrator
You have two safe ways to create the initial owner administrator (public sign-up is always disabled):
- **Option A (CLI — Recommended before opening app publicly):**
  Set `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` (min 8 chars), and `SEED_ADMIN_NAME`, then run:
  ```bash
  npm run seed:admin
  ```
  The script is idempotent and exits without changes if an `ADMIN` already exists.
- **Option B (First-Run UI):**
  If zero `ADMIN` users exist, opening the app presents the one-time **Initial Administrator Setup** screen. Once created, that screen permanently locks out.

---

## 4. Build, Start, and Verification

```bash
npm ci
npm run lint
npm run test
npm run build
NODE_ENV=production npm start
```
The server listens on `PORT` (default `3000`) and serves `/api/*` plus the built Vite SPA/PWA bundle in `dist/`.

---

## 5. Backups & Non-Production Restore Testing

Supabase Free Tier does not include automatic daily backups. FleetKM includes an AES-256-GCM encrypted backup script (`npm run backup`) covering all database tables (`settings`, `users`, `vehicles`, `trips`, `correction_requests`, `audit_logs`) **and** all private odometer photos:

```bash
# Creates backups/fleetkm-<timestamp>.fleetkm.enc (gitignored)
# Uploads automatically to SUPABASE_BACKUP_BUCKET if configured
npm run backup
```

### Testing a Restore on a Non-Production Database
Always verify backups on an isolated test database (`TEST_DATABASE_URL` or `TEST_SQL_DB_NAME` containing `"test"`):
```bash
NODE_ENV=test npm run backup:restore-test
```
Or verify a specific archive file:
```bash
NODE_ENV=test npm run backup:restore-test -- backups/fleetkm-2026-12-01.fleetkm.enc
```
Store `BACKUP_ENCRYPTION_KEY` in a password manager or Cloud Run secret manager separate from the `.fleetkm.enc` archive.

---

## 6. Rollback Procedure

1. **Application Code Rollback (Cloud Run):**
   - Route traffic back to the previous known-good Cloud Run revision (`gcloud run services update-traffic <service> --to-revisions=<prev-revision>=100`).
2. **Database / Storage Rollback:**
   - **Switching back from Supabase to Cloud SQL:** Remove/unset `DATABASE_URL` and `SUPABASE_*` secrets on the service so it falls back to `SQL_HOST`/`SQL_*`, then restore the previous Cloud SQL revision.
   - **Restoring data after a bad migration or accidental data corruption:** Take an immediate safety snapshot (`npm run backup`), verify the target archive on a non-production DB (`NODE_ENV=test npm run backup:restore-test -- <archive>`), then restore into the production database and re-run `npm run supabase:setup` to verify RLS policies remain active.
