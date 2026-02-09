import chalk from 'chalk';
import ora from 'ora';
import { resolve } from 'path';
import { loadConfig } from '../config.js';
import { getDb, getBroker, getRequestsForBroker, listBrokers } from '../store/db.js';
import {
  loadProfile,
  resolveProfileId,
  listProfileIds,
  initKeyring,
} from '../store/profile.js';
import { Verifier } from '../engine/verifier.js';
import { BrowserEngine } from '../engine/browser.js';

export async function verifyCommand(options: {
  broker?: string;
  allConfirmed?: boolean;
  olderThan?: string;
  profile?: string;
}): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();
  const db = getDb(config.dataDir);

  // Resolve profile
  const profileId = resolveProfileId(config.dataDir, options.profile);
  if (!profileId) {
    const ids = listProfileIds(config.dataDir);
    if (ids.length === 0) {
      console.log(chalk.red('\n  No profile found. Run "takedown init" first.\n'));
    } else {
      console.log(chalk.red('\n  Multiple profiles exist. Specify --profile or run "takedown use <name>".\n'));
      console.log(`  Available: ${chalk.cyan(ids.join(', '))}`);
    }
    return;
  }

  const profile = loadProfile(config.dataDir, profileId);
  if (!profile) {
    console.log(chalk.red(`\n  Profile "${profileId}" not found. Run "takedown init" first.\n`));
    return;
  }

  const verifier = new Verifier(db, profile);
  const olderThanDays = parseInt(options.olderThan ?? '45', 10);
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);

  let brokersToVerify;

  if (options.broker) {
    const broker = getBroker(db, options.broker);
    if (!broker) {
      console.log(chalk.red(`\n  Broker not found: ${options.broker}\n`));
      return;
    }
    brokersToVerify = [broker];
  } else if (options.allConfirmed) {
    // Find all brokers with confirmed/sent status older than cutoff
    const allBrokers = listBrokers(db);
    brokersToVerify = allBrokers.filter(broker => {
      const requests = getRequestsForBroker(db, broker.id, profileId);
      return requests.some(r =>
        (r.status === 'confirmed' || r.status === 'sent') &&
        r.sent_at &&
        new Date(r.sent_at) < cutoff,
      );
    });

    if (brokersToVerify.length === 0) {
      console.log(chalk.yellow(`\n  No confirmed requests older than ${olderThanDays} days to verify.\n`));
      return;
    }
  } else {
    console.log(chalk.yellow('\n  Specify --broker <name> or --all-confirmed.\n'));
    console.log('  Examples:');
    console.log('    takedown verify --broker spokeo              # Verify single broker');
    console.log('    takedown verify --all-confirmed               # Verify all confirmed');
    console.log('    takedown verify --all-confirmed --older-than 30  # Custom age threshold');
    console.log('    takedown verify --all-confirmed --profile mike   # Specific profile');
    console.log('');
    return;
  }

  console.log(chalk.bold(`\n  Verifying ${brokersToVerify.length} broker(s) for profile "${profileId}"...\n`));

  // Tier 1: Right-to-Know emails
  console.log(chalk.bold.cyan('  Tier 1: Right-to-Know Emails\n'));

  let rtkSent = 0;
  let rtkFailed = 0;

  for (const broker of brokersToVerify) {
    if (!broker.email) continue;

    const result = await verifier.verifyViaRightToKnow(
      broker,
      config.smtp,
      config.emailFrom,
      config.emailRateLimitMs,
    );

    if (result.success) {
      rtkSent++;
      console.log(`  ${chalk.green('✓')} ${broker.name} — Right-to-Know sent`);
    } else {
      rtkFailed++;
      console.log(`  ${chalk.red('✗')} ${broker.name} — ${result.error}`);
    }
  }

  console.log('');
  if (rtkSent > 0) console.log(`  ${chalk.green('Sent:')}   ${rtkSent} Right-to-Know requests`);
  if (rtkFailed > 0) console.log(`  ${chalk.red('Failed:')} ${rtkFailed}`);

  // Tier 2: Browser verification for people-search brokers
  const searchable = brokersToVerify.filter(b =>
    b.category === 'people-search' && b.opt_out_url,
  );

  if (searchable.length > 0 && config.anthropicApiKey) {
    console.log(chalk.bold.cyan('\n  Tier 2: Browser Verification (people-search brokers)\n'));

    const screenshotDir = resolve(config.dataDir, 'screenshots');
    const browser = new BrowserEngine(screenshotDir, config.anthropicApiKey);

    const spinner = ora('Launching browser...').start();
    try {
      await browser.init();
      spinner.succeed('Browser ready');

      for (const broker of searchable) {
        const result = await verifier.verifyViaBrowser(broker, browser);
        if (result.success) {
          if (result.found) {
            console.log(`  ${chalk.red('!')} ${broker.name} — ${chalk.red('Profile still found')}`);
          } else {
            console.log(`  ${chalk.green('✓')} ${broker.name} — ${chalk.green('Removal verified')}`);
          }
        } else {
          console.log(`  ${chalk.yellow('?')} ${broker.name} — ${result.error}`);
        }
      }

      await browser.close();
    } catch (err) {
      spinner.fail(`Browser error: ${err instanceof Error ? err.message : err}`);
    }
  }

  console.log(chalk.bold('\n  Verification complete.'));
  console.log(`  Run ${chalk.cyan('takedown inbox --scan')} later to check for Right-to-Know responses.`);
  console.log('');
}
