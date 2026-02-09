import chalk from 'chalk';
import ora from 'ora';
import { resolve } from 'path';
import { loadConfig } from '../config.js';
import { getDb, listBrokers, getBroker, getBrokersWithoutRequests } from '../store/db.js';
import {
  loadProfile,
  resolveProfileId,
  listProfileIds,
  initKeyring,
  type Profile,
} from '../store/profile.js';
import { EmailEngine, type TemplateName } from '../engine/email.js';
import { BrowserEngine } from '../engine/browser.js';

export async function runCommand(options: {
  all?: boolean;
  broker?: string;
  dryRun?: boolean;
  template?: string;
  batchSize?: string;
  web?: boolean;
  profile?: string;
}): Promise<void> {
  const config = loadConfig(options.dryRun);
  await initKeyring();

  // Handle --profile all
  if (options.profile === 'all') {
    const ids = listProfileIds(config.dataDir);
    if (ids.length === 0) {
      console.log(chalk.red('\n  No profiles found. Run "takedown init" first.\n'));
      return;
    }
    for (const id of ids) {
      console.log(chalk.bold.cyan(`\n  === Profile: ${id} ===\n`));
      await runForProfile(config, { ...options, profile: id });
    }
    return;
  }

  await runForProfile(config, options);
}

async function runForProfile(config: ReturnType<typeof loadConfig>, options: {
  all?: boolean;
  broker?: string;
  dryRun?: boolean;
  template?: string;
  batchSize?: string;
  web?: boolean;
  profile?: string;
}): Promise<void> {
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

  // Determine template
  const template: TemplateName = (options.template as TemplateName) ?? 'ccpa_delete';
  const validTemplates = ['ccpa_delete', 'ccpa_know', 'gdpr'];
  if (!validTemplates.includes(template)) {
    console.log(chalk.red(`\n  Invalid template: ${template}. Use: ${validTemplates.join(', ')}\n`));
    return;
  }

  // Determine target brokers
  let brokers;
  if (options.broker) {
    const broker = getBroker(db, options.broker);
    if (!broker) {
      console.log(chalk.red(`\n  Broker not found: ${options.broker}\n`));
      return;
    }
    brokers = [broker];
  } else if (options.all) {
    brokers = getBrokersWithoutRequests(db, profileId);

    if (brokers.length === 0) {
      console.log(chalk.yellow(`\n  All brokers have already been contacted for profile "${profileId}".\n`));
      return;
    }
  } else {
    console.log(chalk.yellow('\n  Specify --all or --broker <name>.\n'));
    console.log('  Examples:');
    console.log('    takedown run --all              # All uncontacted brokers');
    console.log('    takedown run --broker spokeo    # Single broker');
    console.log('    takedown run --all --dry-run    # Preview without sending');
    console.log('    takedown run --broker beenverified --web  # Use browser automation');
    console.log('    takedown run --all --profile sarah        # Run for specific profile');
    console.log('');
    return;
  }

  // Split brokers by method
  const emailBrokers = brokers.filter(b => b.email && !options.web);
  const webBrokers = options.web
    ? brokers.filter(b => b.opt_out_url)
    : brokers.filter(b => !b.email && b.opt_out_url);

  const batchSize = options.batchSize ? parseInt(options.batchSize, 10) : undefined;
  const dryRun = options.dryRun ?? false;

  // Email phase
  if (emailBrokers.length > 0) {
    console.log('');
    console.log(chalk.bold(`  ${dryRun ? 'DRY RUN — ' : ''}Sending ${template.replace('_', ' ')} emails`));
    console.log(`  Profile:  ${chalk.cyan(profileId)}`);
    console.log(`  Template: ${chalk.cyan(template)}`);
    console.log(`  Brokers:  ${chalk.cyan(String(batchSize ? Math.min(emailBrokers.length, batchSize) : emailBrokers.length))}`);
    if (batchSize) console.log(`  Batch:    ${chalk.cyan(String(batchSize))}`);
    console.log(`  From:     ${chalk.cyan(profile.email)}`);
    console.log('');

    if (dryRun) {
      const display = batchSize ? emailBrokers.slice(0, batchSize) : emailBrokers;
      for (const broker of display) {
        console.log(`  ${chalk.green('✓')} ${broker.name} → ${chalk.gray(broker.email!)}`);
      }
      console.log(chalk.bold(`\n  ${display.length} emails would be sent.\n`));
    } else {
      const engine = new EmailEngine(config.smtp, config.emailFrom, config.emailRateLimitMs);

      const spinner = ora('Verifying SMTP connection...').start();
      const connected = await engine.verify();
      if (!connected) {
        spinner.fail('SMTP connection failed. Check your .env configuration.');
        return;
      }
      spinner.succeed('SMTP connected');

      let sent = 0;
      let failed = 0;

      await engine.sendBatch(db, emailBrokers, profile, template, {
        dryRun,
        batchSize,
        onProgress: (result, index, total) => {
          if (result.success) {
            sent++;
            console.log(`  ${chalk.green('✓')} [${index + 1}/${total}] ${result.brokerName}`);
          } else {
            failed++;
            console.log(`  ${chalk.red('✗')} [${index + 1}/${total}] ${result.brokerName} — ${result.error}`);
          }
        },
      });

      await engine.close();

      console.log('');
      console.log(chalk.bold('  Email results:'));
      console.log(`  ${chalk.green('Sent:')}   ${sent}`);
      if (failed > 0) console.log(`  ${chalk.red('Failed:')} ${failed}`);
      console.log('');
    }
  }

  // Browser phase
  if (webBrokers.length > 0) {
    if (dryRun) {
      console.log(chalk.bold('  Web form brokers (browser automation):'));
      for (const broker of webBrokers.slice(0, batchSize ?? webBrokers.length)) {
        console.log(`  ${chalk.blue('⌁')} ${broker.name} → ${chalk.gray(broker.opt_out_url!)}`);
      }
      console.log(chalk.bold(`\n  ${webBrokers.length} web forms would be submitted.\n`));
    } else {
      if (!config.anthropicApiKey) {
        console.log(chalk.yellow('\n  ANTHROPIC_API_KEY not set. Skipping web form brokers.\n'));
      } else {
        const screenshotDir = resolve(config.dataDir, 'screenshots');
        const browser = new BrowserEngine(screenshotDir, config.anthropicApiKey);

        const spinner = ora('Launching browser...').start();
        try {
          await browser.init();
          spinner.succeed('Browser ready');
        } catch (err) {
          spinner.fail(`Browser launch failed: ${err instanceof Error ? err.message : err}`);
          return;
        }

        let webSent = 0;
        let webFailed = 0;
        const toProcess = batchSize ? webBrokers.slice(0, batchSize) : webBrokers;

        for (let i = 0; i < toProcess.length; i++) {
          const broker = toProcess[i];
          console.log(`  ${chalk.blue('⌁')} [${i + 1}/${toProcess.length}] ${broker.name}...`);
          const result = await browser.submitOptOut(db, broker, profile);
          if (result.success) {
            webSent++;
            console.log(`    ${chalk.green('✓')} Submitted`);
          } else {
            webFailed++;
            console.log(`    ${chalk.red('✗')} ${result.error}`);
          }
        }

        await browser.close();

        console.log('');
        console.log(chalk.bold('  Browser results:'));
        console.log(`  ${chalk.green('Submitted:')} ${webSent}`);
        if (webFailed > 0) console.log(`  ${chalk.red('Failed:')}    ${webFailed}`);
        console.log('');
      }
    }
  }

  if (emailBrokers.length === 0 && webBrokers.length === 0) {
    console.log(chalk.yellow('\n  No actionable brokers found.\n'));
  }

  console.log(`  Run ${chalk.cyan('takedown status')} to see all request statuses.`);
  console.log('');
}
