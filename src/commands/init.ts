import { writeFileSync, chmodSync, existsSync } from 'fs';
import { resolve } from 'path';
import { input, confirm, password } from '@inquirer/prompts';
import chalk from 'chalk';
import ora from 'ora';
import { loadConfig } from '../config.js';
import { getDb, countBrokers } from '../store/db.js';
import {
  saveProfile,
  loadProfile,
  listProfileIds,
  setActiveProfileId,
  initKeyring,
  isKeyringAvailable,
  slugify,
  type Profile,
  type Address,
} from '../store/profile.js';
import { loadAllBrokerFiles, importBrokersToDb } from '../registry/loader.js';

export async function initCommand(options: { profile?: string }): Promise<void> {
  const config = loadConfig(true);
  await initKeyring();

  console.log(chalk.bold('\n  data-takedown setup\n'));

  const existingIds = listProfileIds(config.dataDir);

  // Determine if we're creating new or updating existing
  let profileId: string | undefined = options.profile;
  let updating = false;

  if (existingIds.length > 0 && !profileId) {
    console.log(`  Existing profiles: ${chalk.cyan(existingIds.join(', '))}\n`);
    const action = await input({
      message: 'Add a new profile or update existing? (new / <profile-name>):',
      default: 'new',
    });

    if (action !== 'new' && existingIds.includes(action)) {
      profileId = action;
      updating = true;
    } else if (action !== 'new') {
      profileId = action; // treat as new profile with this slug
    }
  }

  // Step 1: Profile
  console.log(chalk.bold.cyan('\n  Step 1: Personal Information\n'));
  console.log('  This PII will be included in deletion requests');
  console.log('  so brokers can identify and remove your records.');
  if (isKeyringAvailable()) {
    console.log(chalk.green('  Data will be stored in your OS keychain.\n'));
  } else {
    console.log(chalk.yellow('  Warning: OS keychain unavailable. Data will be stored locally with restricted file permissions.\n'));
  }

  // Load existing profile if updating
  const existing = updating && profileId ? loadProfile(config.dataDir, profileId) : null;

  // Profile slug
  if (!profileId) {
    const suggestedSlug = existingIds.length === 0 ? '' : '';
    profileId = await input({
      message: 'Profile ID (short slug, e.g. "mike", "sarah"):',
      default: suggestedSlug || undefined,
      validate: (val) => {
        const slug = slugify(val);
        if (!slug) return 'Please enter a valid name';
        if (existingIds.includes(slug)) return `Profile "${slug}" already exists`;
        return true;
      },
    });
    profileId = slugify(profileId);
  }

  // Core fields
  const firstName = await input({ message: 'First name:', default: existing?.firstName });
  const lastName = await input({ message: 'Last name:', default: existing?.lastName });
  const middleName = await input({ message: 'Middle name (optional):', default: existing?.middleName ?? '' });
  const email = await input({ message: 'Email address:', default: existing?.email });
  const phone = await input({ message: 'Phone number (optional):', default: existing?.phone ?? '' });
  const dateOfBirth = await input({ message: 'Date of birth (optional, YYYY-MM-DD):', default: existing?.dateOfBirth ?? '' });

  // Primary address
  console.log(chalk.bold.cyan('\n  Address\n'));
  const street = await input({ message: 'Street address (optional):', default: existing?.addresses?.[0]?.street ?? '' });
  const city = await input({ message: 'City (optional):', default: existing?.addresses?.[0]?.city ?? '' });
  const state = await input({ message: 'State (optional):', default: existing?.addresses?.[0]?.state ?? '' });
  const zip = await input({ message: 'ZIP code (optional):', default: existing?.addresses?.[0]?.zip ?? '' });

  const addresses: Address[] = [];
  if (street || city || state || zip) {
    addresses.push({
      street: street || undefined,
      city: city || undefined,
      state: state || undefined,
      zip: zip || undefined,
      country: 'US',
      label: 'current',
    });
  }

  // Additional addresses loop
  let addMore = await confirm({ message: 'Add a former address?', default: false });
  while (addMore) {
    console.log(chalk.gray('  (Former address — helps brokers find older records)'));
    const fStreet = await input({ message: 'Street:' });
    const fCity = await input({ message: 'City:' });
    const fState = await input({ message: 'State:' });
    const fZip = await input({ message: 'ZIP:' });
    const fLabel = await input({ message: 'Label (e.g. "former", "2020-2023"):', default: 'former' });

    addresses.push({
      street: fStreet || undefined,
      city: fCity || undefined,
      state: fState || undefined,
      zip: fZip || undefined,
      country: 'US',
      label: fLabel || 'former',
    });

    addMore = await confirm({ message: 'Add another address?', default: false });
  }

  // Name variants loop
  console.log(chalk.bold.cyan('\n  Name Variants\n'));
  console.log('  Brokers may hold data under maiden names, nicknames, or former names.');
  const nameVariants: string[] = [...(existing?.nameVariants ?? [])];
  if (nameVariants.length > 0) {
    console.log(`  Existing variants: ${chalk.cyan(nameVariants.join(', '))}`);
  }

  let addVariant = await confirm({ message: 'Add a name variant?', default: false });
  while (addVariant) {
    const variant = await input({ message: 'Name variant (e.g. "Jane Doe", "J. Smith"):' });
    if (variant.trim()) {
      nameVariants.push(variant.trim());
    }
    addVariant = await confirm({ message: 'Add another name variant?', default: false });
  }

  // Additional emails loop
  console.log(chalk.bold.cyan('\n  Additional Contact Info\n'));
  const additionalEmails: string[] = [...(existing?.additionalEmails ?? [])];
  if (additionalEmails.length > 0) {
    console.log(`  Existing additional emails: ${chalk.cyan(additionalEmails.join(', '))}`);
  }

  let addEmail = await confirm({ message: 'Add an additional email address?', default: false });
  while (addEmail) {
    const extraEmail = await input({ message: 'Email address:' });
    if (extraEmail.trim()) {
      additionalEmails.push(extraEmail.trim());
    }
    addEmail = await confirm({ message: 'Add another email?', default: false });
  }

  // Additional phones loop
  const additionalPhones: string[] = [...(existing?.additionalPhones ?? [])];
  if (additionalPhones.length > 0) {
    console.log(`  Existing additional phones: ${chalk.cyan(additionalPhones.join(', '))}`);
  }

  let addPhone = await confirm({ message: 'Add an additional phone number?', default: false });
  while (addPhone) {
    const extraPhone = await input({ message: 'Phone number:' });
    if (extraPhone.trim()) {
      additionalPhones.push(extraPhone.trim());
    }
    addPhone = await confirm({ message: 'Add another phone?', default: false });
  }

  // Build and save profile
  const profile: Profile = {
    id: profileId,
    firstName,
    lastName,
    middleName: middleName || undefined,
    nameVariants: nameVariants.length > 0 ? nameVariants : undefined,
    email,
    additionalEmails: additionalEmails.length > 0 ? additionalEmails : undefined,
    phone: phone || undefined,
    additionalPhones: additionalPhones.length > 0 ? additionalPhones : undefined,
    addresses: addresses.length > 0 ? addresses : undefined,
    dateOfBirth: dateOfBirth || undefined,
  };

  saveProfile(config.dataDir, profile);
  setActiveProfileId(config.dataDir, profileId);

  if (isKeyringAvailable()) {
    console.log(chalk.green(`\n  Profile "${profileId}" saved to OS keychain\n`));
  } else {
    console.log(chalk.green(`\n  Profile "${profileId}" saved to data/profiles/${profileId}.json\n`));
  }

  // Step 2: SMTP (only on first profile or if requested)
  const isFirstProfile = existingIds.length === 0 && !updating;
  const envPath = resolve(config.dataDir, '..', '.env');
  const envExists = existsSync(envPath);

  if (isFirstProfile || !envExists) {
    console.log(chalk.bold.cyan('  Step 2: Email Configuration\n'));
    console.log('  Configure SMTP to send deletion request emails.');
    console.log('  For Gmail: use an App Password (not your regular password).');
    console.log('  Generate one at: https://myaccount.google.com/apppasswords\n');

    const setupSmtp = await confirm({ message: 'Configure SMTP now?' });

    if (setupSmtp) {
      const smtpHost = await input({ message: 'SMTP host:', default: 'smtp.gmail.com' });
      const smtpPort = await input({ message: 'SMTP port:', default: '587' });
      const smtpUser = await input({ message: 'SMTP username (email):', default: email });
      const smtpPass = await password({ message: 'SMTP password (app password):' });

      const envContent = [
        `SMTP_HOST=${smtpHost}`,
        `SMTP_PORT=${smtpPort}`,
        `SMTP_USER=${smtpUser}`,
        `SMTP_PASS=${smtpPass}`,
        `EMAIL_FROM=${smtpUser}`,
        `EMAIL_RATE_LIMIT_MS=5000`,
        `EMAIL_BATCH_SIZE=50`,
        '',
        '# IMAP Configuration (for inbox monitoring)',
        `IMAP_HOST=${smtpHost.replace('smtp', 'imap')}`,
        `IMAP_PORT=993`,
        `IMAP_USER=${smtpUser}`,
        `IMAP_PASS=${smtpPass}`,
        '',
        '# Anthropic API Key (for browser automation)',
        'ANTHROPIC_API_KEY=',
      ].join('\n');

      writeFileSync(envPath, envContent + '\n');
      chmodSync(envPath, 0o600);
      console.log(chalk.green('\n  SMTP config saved to .env (permissions: 600)\n'));
    }
  } else if (!updating) {
    console.log(chalk.gray('  SMTP already configured (.env exists). Skipping.\n'));
  }

  // Step 3: Seed broker database (only on first init)
  if (isFirstProfile) {
    console.log(chalk.bold.cyan('  Step 3: Broker Database\n'));

    const spinner = ora('Loading broker registry...').start();

    try {
      const db = getDb(config.dataDir);
      const existingCount = countBrokers(db);

      if (existingCount > 0) {
        spinner.info(`Database already contains ${existingCount} brokers`);
        const reimport = await confirm({ message: 'Re-import broker data?', default: false });
        if (!reimport) {
          console.log(chalk.green('\n  Setup complete!\n'));
          showNextSteps(profileId);
          return;
        }
      }

      const brokers = loadAllBrokerFiles(config.brokersDir);
      if (brokers.length === 0) {
        spinner.warn('No broker YAML files found in brokers/ directory');
        console.log('  Download brokers from: https://github.com/digisamroc/eraser');
      } else {
        const { imported, skipped } = importBrokersToDb(db, brokers);
        spinner.succeed(`Imported ${imported} brokers (${skipped} skipped)`);
      }
    } catch (err) {
      spinner.fail(`Failed to load brokers: ${err instanceof Error ? err.message : err}`);
    }
  }

  console.log(chalk.green('\n  Setup complete!\n'));
  showNextSteps(profileId);
}

function showNextSteps(profileId: string): void {
  console.log(chalk.bold('  Next steps:\n'));
  console.log('  1. Review your brokers:  ' + chalk.cyan('takedown list'));
  console.log('  2. Preview a dry run:    ' + chalk.cyan('takedown run --dry-run --all'));
  console.log('  3. Send to one broker:   ' + chalk.cyan('takedown run --broker spokeo'));
  console.log('  4. Check status:         ' + chalk.cyan('takedown status'));
  console.log('  5. Add another person:   ' + chalk.cyan('takedown init'));
  console.log('  6. List profiles:        ' + chalk.cyan('takedown profiles'));
  console.log(`\n  Active profile: ${chalk.cyan(profileId)}`);
  console.log('');
}
