# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
npx tsx src/cli.ts <command>     # Dev mode (no build step)
npm run build                     # TypeScript compilation (tsc -> dist/)
npx tsc --noEmit                  # Type-check only
node dist/cli.js <command>        # Run built version
```

There is no test suite or linter configured.

## Architecture

Self-hosted CLI for automated CCPA/GDPR data broker removal requests. TypeScript ESM, Commander.js CLI, SQLite, SMTP/IMAP email, Stagehand browser automation.

### Data Flow

Commands (`src/commands/`) load config from `.env`, resolve the active profile, get a DB handle, then delegate to engines (`src/engine/`) which do the actual work (send emails, drive browsers, scan inboxes). Engines call `createRequest`/`updateRequestStatus` in the DB layer to track state. Templates (`src/templates/`) generate the legal email bodies.

### Profile System (PII Storage)

Profiles are stored in the **OS keychain** via `@napi-rs/keyring`, with a file fallback (`data/profiles/*.json`, chmod 600).

Critical pattern: **`initKeyring()` must be called (awaited) before any profile operation**. It dynamically imports the native keyring module. Every command that touches profiles calls this at the top of its handler.

The keyring API is instance-based: `new Entry(service, account).getPassword()` / `.setPassword(val)` / `.deletePassword()`. It is NOT a flat function API. Profile IDs are tracked in a keyring entry at account `__profile_index__` since there's no "list all" operation.

**Profile resolution** (in `resolveProfileId`): explicit `--profile` flag > `data/active-profile.txt` > single-profile auto-select > null (error).

### Database

SQLite via `better-sqlite3`. Schema in `src/store/db.ts`. Singleton pattern — `getDb(dataDir)` creates once, returns cached.

All user-data tables (`requests`, `verifications`, `inbox_events`) have a `profile_id` column. Query functions accept an optional `profileId` parameter for filtering.

**Migrations**: `runMigrations()` runs automatically on DB open. Uses `schema_version` table and checks `pragma_table_info` before ALTER TABLE to be idempotent. When adding new columns, follow the existing pattern in migration version 1.

### Config

`loadConfig(partial?)` in `src/config.ts`. When `partial=true`, missing env vars return empty strings instead of throwing — used by commands that don't need SMTP (init, list, status, profiles). Only `run` (without `--dry-run`) calls `loadConfig()` strictly.

`dataDir` resolves to `<project-root>/data/`, `brokersDir` to `<project-root>/brokers/`.

### Engine Layer

- **EmailEngine** (`src/engine/email.ts`): SMTP via Nodemailer. `sendOne` creates a DB request record, sends, updates status. `sendBatch` adds rate limiting between sends.
- **BrowserEngine** (`src/engine/browser.ts`): Stagehand v3 with `env: 'LOCAL'`, Claude Sonnet model. `submitOptOut` navigates to opt-out URL, uses `act()` with template variables, screenshots result. `searchForProfile` is used for verification.
- **InboxMonitor** (`src/engine/inbox.ts`): ImapFlow IMAP client. Matches incoming emails to brokers by domain. Classifies responses as confirmed/denied/needs_action/unknown via keyword matching.
- **Verifier** (`src/engine/verifier.ts`): Two-tier verification — sends Right-to-Know emails (tier 1) and browser-searches people-search sites (tier 2).

### Templates

All three templates (`ccpa-delete`, `ccpa-know`, `gdpr`) use `buildIdentifiers()` from `src/templates/identifiers.ts` to render the PII block. This shared function handles name variants, multiple addresses, additional emails/phones. When modifying PII rendering, edit `identifiers.ts` — not the individual templates.

### Broker Data

764 brokers imported from `brokers/eraser-brokers.yaml` (Eraser project format). Loader in `src/registry/loader.ts` normalizes YAML to the `Broker` interface and assigns priority/method based on available fields.

### Stagehand Usage

Stagehand is imported as `import { Stagehand } from '@browserbasehq/stagehand'`. Constructor takes `{ env: 'LOCAL', model: { modelName, apiKey }, ... }`. Uses `act()` for form filling with `{{ variable }}` interpolation and `extract()` with Zod schemas for page data extraction.
