import chalk from 'chalk';
import ora from 'ora';
import Table from 'cli-table3';
import { loadConfig } from '../config.js';
import { getDb, getInboxEvents } from '../store/db.js';
import { InboxMonitor } from '../engine/inbox.js';
import { resolveProfileId, listProfileIds, initKeyring } from '../store/profile.js';

export async function inboxCommand(options: {
  scan?: boolean;
  days?: string;
  profile?: string;
}): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();
  const db = getDb(config.dataDir);

  // Resolve profile for filtering (optional)
  let profileId: string | undefined;
  const ids = listProfileIds(config.dataDir);
  if (ids.length > 0 && options.profile !== 'all') {
    profileId = resolveProfileId(config.dataDir, options.profile) ?? undefined;
  }

  if (options.scan) {
    // Live scan
    if (!config.imap.host || !config.imap.user || !config.imap.pass) {
      console.log(chalk.red('\n  IMAP not configured. Run "takedown init" and configure IMAP.\n'));
      return;
    }

    const spinner = ora('Connecting to IMAP server...').start();
    const monitor = new InboxMonitor(config.imap);

    try {
      await monitor.connect();
      spinner.text = 'Loading broker domains...';
      monitor.loadBrokerDomains(db);

      const days = parseInt(options.days ?? '90', 10);
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      spinner.text = `Scanning inbox (last ${days} days)...`;
      const events = await monitor.scanForResponses(db, { since, profileId });
      await monitor.disconnect();

      if (events.length === 0) {
        spinner.info('No broker responses found in inbox');
      } else {
        spinner.succeed(`Found ${events.length} broker responses`);
        displayEvents(events);
      }
    } catch (err) {
      spinner.fail(`IMAP error: ${err instanceof Error ? err.message : err}`);
    }
    return;
  }

  // Show cached inbox events
  const events = getInboxEvents(db, undefined, profileId);
  if (events.length === 0) {
    console.log(chalk.gray('\n  No inbox events recorded. Run "takedown inbox --scan" to scan.\n'));
    return;
  }

  console.log(chalk.bold(`\n  Inbox events (${events.length}):\n`));
  if (profileId) console.log(`  Profile: ${chalk.cyan(profileId)}\n`);
  displayEvents(events);
}

function displayEvents(events: { broker_id: string | null; from_address: string | null; subject: string | null; parsed_status: string | null; received_at: string | null }[]): void {
  const table = new Table({
    head: [
      chalk.cyan('Broker'),
      chalk.cyan('From'),
      chalk.cyan('Subject'),
      chalk.cyan('Status'),
      chalk.cyan('Date'),
    ],
    colWidths: [20, 28, 30, 14, 22],
    style: { head: [], border: ['gray'] },
    wordWrap: true,
  });

  const statusColors: Record<string, (s: string) => string> = {
    confirmed: chalk.green,
    denied: chalk.red,
    needs_action: chalk.yellow,
    unknown: chalk.gray,
  };

  for (const event of events) {
    const color = statusColors[event.parsed_status ?? 'unknown'] ?? chalk.gray;
    table.push([
      event.broker_id ?? '—',
      event.from_address ?? '—',
      (event.subject ?? '—').slice(0, 28),
      color(event.parsed_status ?? 'unknown'),
      event.received_at ? new Date(event.received_at).toLocaleDateString() : '—',
    ]);
  }

  console.log(table.toString());
  console.log('');
}
