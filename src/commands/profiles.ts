import chalk from 'chalk';
import Table from 'cli-table3';
import { loadConfig } from '../config.js';
import { getDb, getRequestCountByProfile } from '../store/db.js';
import {
  listProfiles,
  getActiveProfileId,
  getFullName,
  initKeyring,
  isKeyringAvailable,
} from '../store/profile.js';

export async function profilesCommand(): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();

  const profiles = listProfiles(config.dataDir);
  const activeId = getActiveProfileId(config.dataDir);

  if (profiles.length === 0) {
    console.log(chalk.yellow('\n  No profiles found. Run "takedown init" to create one.\n'));
    return;
  }

  const db = getDb(config.dataDir);
  const requestCounts = getRequestCountByProfile(db);

  console.log(chalk.bold(`\n  Profiles (${profiles.length}):\n`));

  const table = new Table({
    head: [
      chalk.cyan(''),
      chalk.cyan('ID'),
      chalk.cyan('Name'),
      chalk.cyan('Email'),
      chalk.cyan('Variants'),
      chalk.cyan('Requests'),
    ],
    style: { head: [], border: ['gray'] },
  });

  for (const profile of profiles) {
    const isActive = profile.id === activeId;
    const variantCount = (profile.nameVariants?.length ?? 0)
      + (profile.additionalEmails?.length ?? 0)
      + (profile.additionalPhones?.length ?? 0)
      + Math.max(0, (profile.addresses?.length ?? 0) - 1);

    table.push([
      isActive ? chalk.green('*') : ' ',
      isActive ? chalk.green.bold(profile.id) : profile.id,
      getFullName(profile),
      profile.email,
      variantCount > 0 ? String(variantCount) : chalk.gray('0'),
      String(requestCounts[profile.id] ?? 0),
    ]);
  }

  console.log(table.toString());

  const storage = isKeyringAvailable() ? 'OS keychain' : 'local files (data/profiles/)';
  console.log(chalk.gray(`\n  Storage: ${storage}`));
  if (activeId) console.log(chalk.gray(`  Active:  ${activeId}`));
  console.log('');
}
