import { Stagehand } from '@browserbasehq/stagehand';
import { z } from 'zod';
import { mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';
import type { Broker } from '../store/db.js';
import { createRequest, updateRequestStatus } from '../store/db.js';
import type { Profile } from '../store/profile.js';
import { getFullName, getFullAddress, getAllNameVariants } from '../store/profile.js';
import type Database from 'better-sqlite3';

interface BrowserResult {
  brokerId: string;
  brokerName: string;
  success: boolean;
  screenshotPath?: string;
  error?: string;
}

function buildVariables(profile: Profile): Record<string, string> {
  const vars: Record<string, string> = {
    firstName: profile.firstName,
    lastName: profile.lastName,
    fullName: getFullName(profile),
    email: profile.email,
  };
  if (profile.middleName) vars.middleName = profile.middleName;
  if (profile.phone) vars.phone = profile.phone;

  // Use primary address
  if (profile.addresses && profile.addresses.length > 0) {
    const addr = profile.addresses[0];
    if (addr.street) vars.street = addr.street;
    if (addr.city) vars.city = addr.city;
    if (addr.state) vars.state = addr.state;
    if (addr.zip) vars.zip = addr.zip;
  }

  if (profile.dateOfBirth) vars.dateOfBirth = profile.dateOfBirth;

  // Include name variants as a comma-separated string for forms that accept it
  if (profile.nameVariants && profile.nameVariants.length > 0) {
    vars.nameVariants = profile.nameVariants.join(', ');
  }

  return vars;
}

export class BrowserEngine {
  private stagehand: InstanceType<typeof Stagehand> | null = null;
  private screenshotDir: string;
  private anthropicApiKey: string;

  constructor(screenshotDir: string, anthropicApiKey: string) {
    this.screenshotDir = screenshotDir;
    this.anthropicApiKey = anthropicApiKey;
    mkdirSync(this.screenshotDir, { recursive: true });
  }

  async init(): Promise<void> {
    this.stagehand = new Stagehand({
      env: 'LOCAL',
      model: {
        modelName: 'claude-sonnet-4-5-20250929',
        apiKey: this.anthropicApiKey,
      },
      verbose: 0,
      selfHeal: true,
      disablePino: true,
    });
    await this.stagehand.init();
  }

  async submitOptOut(
    db: Database.Database,
    broker: Broker,
    profile: Profile,
  ): Promise<BrowserResult> {
    if (!this.stagehand) throw new Error('Browser not initialized');
    if (!broker.opt_out_url) {
      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: false,
        error: 'No opt-out URL',
      };
    }

    const requestId = createRequest(db, {
      broker_id: broker.id,
      profile_id: profile.id,
      method: 'web_form',
      template: 'browser_optout',
      status: 'pending',
    });

    const variables = buildVariables(profile);
    const screenshotPath = resolve(this.screenshotDir, `${broker.id}-${Date.now()}.png`);

    try {
      // Navigate to opt-out page
      const page = this.stagehand.context.activePage()!;
      await page.goto(broker.opt_out_url, { waitUntil: 'domcontentloaded' });

      // Use broker-specific instructions or generic ones
      const instruction = broker.instructions ??
        `Fill out this opt-out/removal form with the following information. ` +
        `Use first name: {{firstName}}, last name: {{lastName}}, ` +
        `email: {{email}}` +
        (profile.phone ? `, phone: {{phone}}` : '') +
        (profile.addresses?.[0] ? `, address: {{street}}, {{city}}, {{state}} {{zip}}` : '') +
        `. Submit the form when complete.`;

      await this.stagehand.act(instruction, { variables });

      // Take screenshot as evidence
      await page.screenshot({ path: screenshotPath });

      // Try to extract confirmation
      const result = await this.stagehand.extract(
        'Extract any confirmation message, reference number, or success indicator from this page.',
        z.object({
          confirmed: z.boolean().describe('Whether the page shows a confirmation or success message'),
          message: z.string().describe('The confirmation or status message shown'),
          referenceNumber: z.string().optional().describe('Any reference or confirmation number'),
        }),
      );

      const status = result.confirmed ? 'sent' : 'sent';
      const sentAt = new Date().toISOString();

      updateRequestStatus(db, requestId, status, {
        sent_at: sentAt,
        screenshot_path: screenshotPath,
      });

      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: true,
        screenshotPath,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);

      // Still try to screenshot on failure
      try {
        const page = this.stagehand.context.activePage();
        if (page) await page.screenshot({ path: screenshotPath });
      } catch {}

      updateRequestStatus(db, requestId, 'failed', {
        error: errorMsg,
        screenshot_path: existsSync(screenshotPath) ? screenshotPath : undefined,
      });

      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: false,
        screenshotPath: existsSync(screenshotPath) ? screenshotPath : undefined,
        error: errorMsg,
      };
    }
  }

  async searchForProfile(
    broker: Broker,
    profile: Profile,
  ): Promise<{ found: boolean; screenshotPath: string }> {
    if (!this.stagehand) throw new Error('Browser not initialized');

    const searchUrl = broker.opt_out_url ?? broker.website;
    if (!searchUrl) throw new Error('No URL for broker');

    const screenshotPath = resolve(this.screenshotDir, `verify-${broker.id}-${Date.now()}.png`);
    const variables = buildVariables(profile);

    const page = this.stagehand.context.activePage()!;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });

    await this.stagehand.act(
      'Search for a person with name {{fullName}} in {{city}}, {{state}}',
      { variables },
    );

    // Wait for results
    await new Promise(r => setTimeout(r, 3000));
    await page.screenshot({ path: screenshotPath });

    // Build search criteria including name variants
    const nameList = getAllNameVariants(profile);
    const nameSearchText = nameList.length > 1
      ? `any of these names: ${nameList.join(', ')}`
      : `the name ${nameList[0]}`;

    const result = await this.stagehand.extract(
      `Check if search results contain a person matching ${nameSearchText} from {{city}}, {{state}}. ` +
      `Look for matching name and location.`,
      z.object({
        found: z.boolean().describe('Whether a matching person was found in results'),
        matchDetails: z.string().optional().describe('Details about the match if found'),
      }),
    );

    return {
      found: result.found,
      screenshotPath,
    };
  }

  async close(): Promise<void> {
    if (this.stagehand) {
      await this.stagehand.close();
      this.stagehand = null;
    }
  }
}
