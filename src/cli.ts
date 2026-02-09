#!/usr/bin/env node
import { Command } from 'commander';
import { initCommand } from './commands/init.js';
import { listCommand } from './commands/list.js';
import { runCommand } from './commands/run.js';
import { statusCommand } from './commands/status.js';
import { inboxCommand } from './commands/inbox.js';
import { verifyCommand } from './commands/verify.js';
import { addCommand } from './commands/add.js';
import { profilesCommand } from './commands/profiles.js';
import { useCommand } from './commands/use.js';

const program = new Command();

program
  .name('takedown')
  .description('Automated CCPA/GDPR data broker removal requests')
  .version('0.1.0');

program
  .command('init')
  .description('Interactive setup: PII profile, SMTP, and broker database')
  .option('--profile <name>', 'Create or update a specific profile')
  .action(initCommand);

program
  .command('list')
  .description('List known data brokers')
  .option('-c, --category <category>', 'Filter by category (people-search, background-check, marketing)')
  .option('-p, --priority <priority>', 'Filter by priority (critical, high, normal, low)')
  .option('-m, --method <method>', 'Filter by method (email, web_form, hybrid)')
  .option('-l, --limit <number>', 'Max brokers to display', '50')
  .action(listCommand);

program
  .command('run')
  .description('Send opt-out requests to data brokers')
  .option('-a, --all', 'Send to all uncontacted brokers')
  .option('-b, --broker <name>', 'Send to a specific broker by ID')
  .option('-d, --dry-run', 'Preview without sending')
  .option('-t, --template <template>', 'Email template: ccpa_delete, ccpa_know, gdpr', 'ccpa_delete')
  .option('-s, --batch-size <number>', 'Max emails to send in this batch')
  .option('-w, --web', 'Use browser automation (even for brokers with email)')
  .option('--profile <name>', 'Run for a specific profile (or "all")')
  .action(runCommand);

program
  .command('status')
  .description('Dashboard of request statuses')
  .option('--profile <name>', 'Show status for a specific profile')
  .action(statusCommand);

program
  .command('inbox')
  .description('Scan email inbox for broker responses')
  .option('-s, --scan', 'Live scan via IMAP')
  .option('-d, --days <number>', 'Scan last N days', '90')
  .option('--profile <name>', 'Filter by profile')
  .action(inboxCommand);

program
  .command('verify')
  .description('Verify data removal (Right-to-Know + browser)')
  .option('-b, --broker <name>', 'Verify a specific broker')
  .option('-a, --all-confirmed', 'Verify all brokers with confirmed status')
  .option('-o, --older-than <days>', 'Only verify requests older than N days', '45')
  .option('--profile <name>', 'Verify for a specific profile')
  .action(verifyCommand);

program
  .command('add')
  .description('Add a broker manually')
  .argument('<name>', 'Broker name')
  .option('-e, --email <email>', 'Broker privacy email')
  .option('-u, --url <url>', 'Opt-out URL')
  .option('-w, --website <url>', 'Broker website')
  .option('-c, --category <category>', 'Broker category')
  .action(addCommand);

program
  .command('profiles')
  .description('List all profiles with request counts')
  .action(profilesCommand);

program
  .command('use')
  .description('Set the active profile')
  .argument('<name>', 'Profile ID to activate')
  .action(useCommand);

program.parse();
