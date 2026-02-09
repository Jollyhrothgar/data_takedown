import chalk from 'chalk';
import Table from 'cli-table3';
import { loadConfig } from '../config.js';
import { getDb, listBrokers, countBrokers, getLatestRequest } from '../store/db.js';

export function listCommand(options: {
  category?: string;
  priority?: string;
  method?: string;
  limit?: string;
}): void {
  const config = loadConfig(true);
  const db = getDb(config.dataDir);

  const total = countBrokers(db);
  if (total === 0) {
    console.log(chalk.yellow('\n  No brokers in database. Run "takedown init" first.\n'));
    return;
  }

  const brokers = listBrokers(db, {
    category: options.category,
    priority: options.priority,
    method: options.method,
  });

  const limit = options.limit ? parseInt(options.limit, 10) : 50;
  const display = brokers.slice(0, limit);

  const table = new Table({
    head: [
      chalk.cyan('ID'),
      chalk.cyan('Name'),
      chalk.cyan('Category'),
      chalk.cyan('Method'),
      chalk.cyan('Priority'),
      chalk.cyan('Status'),
    ],
    colWidths: [25, 30, 18, 12, 10, 12],
    style: { head: [], border: ['gray'] },
  });

  for (const broker of display) {
    const latest = getLatestRequest(db, broker.id);
    const status = latest?.status ?? '—';
    const statusColor = {
      pending: chalk.yellow,
      sent: chalk.blue,
      confirmed: chalk.green,
      verified: chalk.green.bold,
      failed: chalk.red,
      bounced: chalk.red,
    }[status] ?? chalk.gray;

    table.push([
      broker.id,
      broker.name,
      broker.category ?? '—',
      broker.method,
      broker.priority,
      statusColor(status),
    ]);
  }

  console.log(`\n  ${chalk.bold(`Brokers`)} (${display.length} of ${brokers.length} shown, ${total} total)\n`);
  console.log(table.toString());

  if (brokers.length > limit) {
    console.log(chalk.gray(`\n  Showing first ${limit}. Use --limit to see more.\n`));
  }

  // Category summary
  const cats: Record<string, number> = {};
  const methods: Record<string, number> = {};
  for (const b of listBrokers(db)) {
    cats[b.category ?? 'unknown'] = (cats[b.category ?? 'unknown'] ?? 0) + 1;
    methods[b.method] = (methods[b.method] ?? 0) + 1;
  }

  console.log(chalk.bold('\n  Summary:'));
  console.log('  Categories: ' + Object.entries(cats).map(([k, v]) => `${k} (${v})`).join(', '));
  console.log('  Methods:    ' + Object.entries(methods).map(([k, v]) => `${k} (${v})`).join(', '));
  console.log('');
}
