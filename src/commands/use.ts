import chalk from 'chalk';
import { loadConfig } from '../config.js';
import {
  listProfileIds,
  setActiveProfileId,
  initKeyring,
} from '../store/profile.js';

export async function useCommand(name: string): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();

  const ids = listProfileIds(config.dataDir);

  if (!ids.includes(name)) {
    console.log(chalk.red(`\n  Profile "${name}" not found.\n`));
    if (ids.length > 0) {
      console.log(`  Available profiles: ${chalk.cyan(ids.join(', '))}`);
    } else {
      console.log('  No profiles exist. Run "takedown init" to create one.');
    }
    console.log('');
    return;
  }

  setActiveProfileId(config.dataDir, name);
  console.log(chalk.green(`\n  Active profile set to "${name}"\n`));
}
