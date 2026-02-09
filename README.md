# data-takedown

Self-hosted CLI tool for automated CCPA/GDPR data broker removal requests. Replaces paid services like Incogni/DeleteMe with a local-first approach that keeps your PII under your control.

## What It Does

1. Maintains a database of 764+ data brokers (sourced from the [Eraser](https://github.com/digisamroc/eraser) project)
2. Sends legally-compliant CCPA deletion, CCPA right-to-know, and GDPR erasure emails to brokers on your behalf
3. Automates web form opt-outs via AI-driven browser automation (Stagehand + Claude)
4. Monitors your inbox for broker responses and classifies them
5. Verifies removal by re-searching broker sites and sending follow-up right-to-know requests
6. Supports multiple profiles for household members

## Prerequisites

- Node.js 20+
- An email account with SMTP/IMAP access (Gmail with App Password works well)
- Anthropic API key (optional, for browser automation features)

## Setup

```bash
npm install
npx tsx src/cli.ts init
```

The `init` wizard walks you through:
1. Creating a profile (name, email, phone, addresses, name variants)
2. Configuring SMTP/IMAP email
3. Importing the broker database

Profile data is stored in your OS keychain (macOS Keychain, Linux Secret Service, Windows Credential Manager). Falls back to local files with `chmod 600` on systems without a keychain.

## Commands

### Core Workflow

```bash
# Send deletion requests to all uncontacted brokers
takedown run --all

# Preview what would be sent (no emails sent)
takedown run --dry-run --all

# Send to a specific broker
takedown run --broker spokeo

# Use browser automation for web form brokers
takedown run --broker beenverified --web

# Choose email template
takedown run --all --template gdpr           # GDPR erasure
takedown run --all --template ccpa_know      # Right-to-know
takedown run --all --template ccpa_delete    # Deletion (default)

# Limit batch size
takedown run --all --batch-size 20
```

### Monitoring

```bash
# Check request statuses
takedown status

# Scan inbox for broker responses
takedown inbox --scan
takedown inbox --scan --days 30

# View cached inbox events
takedown inbox
```

### Verification

```bash
# Verify removal for a specific broker
takedown verify --broker spokeo

# Verify all confirmed requests older than 45 days
takedown verify --all-confirmed

# Custom age threshold
takedown verify --all-confirmed --older-than 30
```

Verification works in two tiers:
1. **Right-to-Know emails** sent to brokers requesting what data they still hold
2. **Browser verification** that searches people-search sites to confirm your profile is gone

### Broker Management

```bash
# List all brokers
takedown list

# Filter by category, method, or priority
takedown list --category people-search
takedown list --method web_form
takedown list --priority high

# Add a broker manually
takedown add "New Broker" --email privacy@newbroker.com
takedown add "Web Broker" --url https://broker.com/optout --website https://broker.com
```

### Multi-Profile (Household)

```bash
# Create additional profiles
takedown init
takedown init --profile sarah

# List all profiles
takedown profiles

# Switch active profile
takedown use sarah

# Run for a specific profile
takedown run --all --profile sarah

# Run for all profiles
takedown run --all --profile all

# Check status per profile
takedown status --profile mike
```

Profile resolution order:
1. Explicit `--profile` flag
2. Active profile (set via `takedown use`)
3. Auto-select if only one profile exists

## Architecture

```
src/
  cli.ts                  # Commander.js entry point
  config.ts               # .env config loader
  commands/
    init.ts               # Setup wizard (profile, SMTP, broker import)
    run.ts                # Send opt-out requests
    status.ts             # Request status dashboard
    inbox.ts              # IMAP inbox scanner
    verify.ts             # Removal verification
    list.ts               # Broker listing
    add.ts                # Manual broker addition
    profiles.ts           # Profile listing
    use.ts                # Active profile switching
  engine/
    email.ts              # SMTP email sending with rate limiting
    browser.ts            # Stagehand browser automation
    inbox.ts              # IMAP monitoring and response classification
    verifier.ts           # Right-to-Know + browser verification
  store/
    profile.ts            # Profile CRUD (OS keychain or file fallback)
    db.ts                 # SQLite schema, migrations, queries
  registry/
    loader.ts             # YAML broker data import
  templates/
    ccpa-delete.ts        # CCPA deletion request template
    ccpa-know.ts          # CCPA right-to-know template
    gdpr.ts               # GDPR erasure request template
    identifiers.ts        # Shared PII identifier block builder
brokers/
  eraser-brokers.yaml     # 764 broker records
scripts/
  chrome                  # Launch Chrome with remote debugging for MCP
data/                     # Runtime data (gitignored)
  takedown.db             # SQLite database
  active-profile.txt      # Current active profile
  profiles/               # Fallback profile storage (if no keychain)
  screenshots/            # Browser automation evidence
```

### Key Technologies

| Component | Technology |
|-----------|-----------|
| CLI framework | Commander.js |
| Database | SQLite via better-sqlite3 |
| Email sending | Nodemailer (SMTP) |
| Inbox monitoring | ImapFlow (IMAP) |
| Browser automation | Stagehand v3 (Playwright + Claude) |
| PII storage | @napi-rs/keyring (OS keychain) |
| Schema validation | Zod |
| Interactive prompts | @inquirer/prompts |

### Profile Schema

Profiles capture all the ways a broker might store your data:

| Field | Description |
|-------|-------------|
| `id` | Slug identifier (e.g. "mike") |
| `firstName`, `lastName`, `middleName` | Legal name |
| `nameVariants` | Maiden names, nicknames, former names |
| `email` | Primary email |
| `additionalEmails` | Old/work/alternate email addresses |
| `phone` | Primary phone |
| `additionalPhones` | Old/alternate phone numbers |
| `addresses` | Array with labels ("current", "former") |
| `dateOfBirth` | Optional, helps brokers locate records |

### Database Schema

The SQLite database tracks:
- **brokers** - 764+ broker records with email, opt-out URL, category, priority
- **requests** - Every opt-out request sent, with status tracking (`pending` -> `sent` -> `confirmed` -> `verified`)
- **verifications** - Right-to-Know and browser verification results
- **inbox_events** - Broker email responses with automated classification

All tables with user data include a `profile_id` column for multi-profile support. Existing databases are automatically migrated.

### Email Templates

All templates include a comprehensive identifier block with name variants, multiple addresses, and additional contact info to maximize the chance brokers find and remove all your records.

## Security

- **PII storage**: OS keychain by default (macOS Keychain, Linux Secret Service, Windows Credential Manager). File fallback uses `chmod 600`.
- **SMTP credentials**: Stored in `.env` with `chmod 600`
- **Data directory**: Entirely gitignored
- **No third-party data transmission**: Everything runs locally. Emails go directly to brokers.

## Development

```bash
# Run in dev mode
npx tsx src/cli.ts <command>

# Build
npm run build

# Run built version
node dist/cli.js <command>
```

## .env Configuration

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=xxxx-xxxx-xxxx-xxxx
EMAIL_FROM=you@gmail.com
EMAIL_RATE_LIMIT_MS=5000
EMAIL_BATCH_SIZE=50

IMAP_HOST=imap.gmail.com
IMAP_PORT=993
IMAP_USER=you@gmail.com
IMAP_PASS=xxxx-xxxx-xxxx-xxxx

ANTHROPIC_API_KEY=sk-ant-...
```

## Broker Data

Broker records are sourced from the [Eraser project](https://github.com/digisamroc/eraser) and stored in `brokers/eraser-brokers.yaml`. Each broker includes:

- Name and ID
- Privacy/opt-out email address
- Opt-out URL (for web form automation)
- Website
- Category (people-search, background-check, marketing, etc.)
- Region (US, EU, etc.)
