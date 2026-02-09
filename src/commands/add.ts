import chalk from 'chalk';
import { loadConfig } from '../config.js';
import { getDb, upsertBroker, getBroker } from '../store/db.js';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function addCommand(name: string, options: {
  email?: string;
  url?: string;
  website?: string;
  category?: string;
}): void {
  const config = loadConfig(true);
  const db = getDb(config.dataDir);

  const id = slugify(name);
  const existing = getBroker(db, id);

  if (existing) {
    console.log(chalk.yellow(`\n  Broker "${id}" already exists. Updating...\n`));
  }

  let method = 'email';
  if (options.url && !options.email) method = 'web_form';
  else if (options.url && options.email) method = 'hybrid';

  upsertBroker(db, {
    id,
    name,
    category: options.category ?? null,
    priority: 'normal',
    method,
    opt_out_url: options.url ?? null,
    email: options.email ?? null,
    website: options.website ?? null,
    region: 'us',
    instructions: null,
    required_fields: null,
    source: 'manual',
  });

  console.log(chalk.green(`\n  ${existing ? 'Updated' : 'Added'} broker: ${name}`));
  console.log(`  ID:       ${chalk.cyan(id)}`);
  console.log(`  Method:   ${method}`);
  if (options.email) console.log(`  Email:    ${options.email}`);
  if (options.url) console.log(`  Opt-out:  ${options.url}`);
  if (options.website) console.log(`  Website:  ${options.website}`);
  console.log('');
}
