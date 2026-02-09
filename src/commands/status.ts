import chalk from 'chalk';
import Table from 'cli-table3';
import { loadConfig } from '../config.js';
import { getDb, countBrokers, getStatusCounts, getRecentRequests } from '../store/db.js';
import { resolveProfileId, listProfileIds, initKeyring } from '../store/profile.js';

export async function statusCommand(options: { profile?: string }): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();
  const db = getDb(config.dataDir);

  // Resolve profile (optional — if no profiles exist, show all)
  const ids = listProfileIds(config.dataDir);
  let profileId: string | undefined;

  if (ids.length > 0) {
    const resolved = resolveProfileId(config.dataDir, options.profile);
    if (!resolved && ids.length > 1 && options.profile !== 'all') {
      console.log(chalk.yellow('\n  Multiple profiles exist. Showing all requests.'));
      console.log(`  Use --profile <name> to filter. Available: ${chalk.cyan(ids.join(', '))}\n`);
    } else if (resolved && options.profile !== 'all') {
      profileId = resolved;
    }
  }

  const totalBrokers = countBrokers(db);
  const statusCounts = getStatusCounts(db, profileId);
  const recent = getRecentRequests(db, 15, profileId);

  console.log(chalk.bold('\n  data-takedown status\n'));
  if (profileId) {
    console.log(`  Profile: ${chalk.cyan(profileId)}`);
  }

  // Overview
  const totalRequests = Object.values(statusCounts).reduce((a, b) => a + b, 0);

  console.log(`  Brokers in database: ${chalk.cyan(String(totalBrokers))}`);
  console.log(`  Total requests sent: ${chalk.cyan(String(totalRequests))}`);
  console.log('');

  // Status breakdown
  if (totalRequests > 0) {
    const statusTable = new Table({
      head: [chalk.cyan('Status'), chalk.cyan('Count'), chalk.cyan('Percentage')],
      style: { head: [], border: ['gray'] },
    });

    const statusOrder = ['pending', 'sent', 'confirmed', 'verified', 'removed', 'failed', 'bounced'];
    const statusColors: Record<string, (s: string) => string> = {
      pending: chalk.yellow,
      sent: chalk.blue,
      confirmed: chalk.green,
      verified: chalk.green.bold,
      removed: chalk.green.bold,
      failed: chalk.red,
      bounced: chalk.red,
    };

    for (const status of statusOrder) {
      const count = statusCounts[status] ?? 0;
      if (count === 0) continue;
      const pct = ((count / totalRequests) * 100).toFixed(1);
      const color = statusColors[status] ?? chalk.gray;
      statusTable.push([color(status), String(count), `${pct}%`]);
    }

    console.log(chalk.bold('  Request status breakdown:\n'));
    console.log(statusTable.toString());
    console.log('');
  }

  // Recent activity
  if (recent.length > 0) {
    const recentTable = new Table({
      head: [
        chalk.cyan('Broker'),
        chalk.cyan('Method'),
        chalk.cyan('Status'),
        chalk.cyan('Sent'),
      ],
      colWidths: [30, 10, 12, 22],
      style: { head: [], border: ['gray'] },
    });

    for (const req of recent) {
      const statusColor = {
        pending: chalk.yellow,
        sent: chalk.blue,
        confirmed: chalk.green,
        verified: chalk.green.bold,
        failed: chalk.red,
        bounced: chalk.red,
      }[req.status] ?? chalk.gray;

      recentTable.push([
        req.broker_name,
        req.method,
        statusColor(req.status),
        req.sent_at ? new Date(req.sent_at).toLocaleString() : '—',
      ]);
    }

    console.log(chalk.bold('  Recent activity:\n'));
    console.log(recentTable.toString());
  } else {
    console.log(chalk.gray('  No requests sent yet. Run "takedown run --all" to start.\n'));
  }

  console.log('');
}
