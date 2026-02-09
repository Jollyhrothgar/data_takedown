import type Database from 'better-sqlite3';
import type { Profile } from '../store/profile.js';
import type { Broker } from '../store/db.js';
import { createVerification, getRequestsForBroker, updateRequestStatus } from '../store/db.js';
import { EmailEngine } from './email.js';
import { BrowserEngine } from './browser.js';
import type { SmtpConfig } from '../config.js';

interface VerifyResult {
  brokerId: string;
  brokerName: string;
  method: 'email_rtk' | 'browser_search';
  success: boolean;
  found?: boolean;
  error?: string;
}

export class Verifier {
  private db: Database.Database;
  private profile: Profile;

  constructor(db: Database.Database, profile: Profile) {
    this.db = db;
    this.profile = profile;
  }

  async verifyViaRightToKnow(
    broker: Broker,
    smtpConfig: SmtpConfig,
    emailFrom: string,
    rateLimitMs: number,
    dryRun: boolean = false,
  ): Promise<VerifyResult> {
    if (!broker.email) {
      return {
        brokerId: broker.id,
        brokerName: broker.name,
        method: 'email_rtk',
        success: false,
        error: 'No email address for broker',
      };
    }

    const engine = new EmailEngine(smtpConfig, emailFrom, rateLimitMs);

    const result = await engine.sendOne(this.db, broker, this.profile, 'ccpa_know', dryRun);
    await engine.close();

    if (result.success) {
      // Record verification attempt
      const requests = getRequestsForBroker(this.db, broker.id, this.profile.id);
      const confirmedReq = requests.find(r => r.status === 'confirmed' || r.status === 'sent');

      createVerification(this.db, {
        broker_id: broker.id,
        profile_id: this.profile.id,
        request_id: confirmedReq?.id,
        method: 'email_rtk',
        found: -1, // unknown until response
        notes: 'Right-to-Know request sent, awaiting response',
      });
    }

    return {
      brokerId: broker.id,
      brokerName: broker.name,
      method: 'email_rtk',
      success: result.success,
      error: result.error,
    };
  }

  async verifyViaBrowser(
    broker: Broker,
    browserEngine: BrowserEngine,
  ): Promise<VerifyResult> {
    try {
      const { found, screenshotPath } = await browserEngine.searchForProfile(broker, this.profile);

      const requests = getRequestsForBroker(this.db, broker.id, this.profile.id);
      const confirmedReq = requests.find(r => r.status === 'confirmed' || r.status === 'sent');

      createVerification(this.db, {
        broker_id: broker.id,
        profile_id: this.profile.id,
        request_id: confirmedReq?.id,
        method: 'browser_search',
        found: found ? 1 : 0,
        notes: found ? 'Profile still found on broker site' : 'Profile not found — removal verified',
        screenshot_path: screenshotPath,
      });

      if (!found && confirmedReq) {
        updateRequestStatus(this.db, confirmedReq.id, 'verified', {
          verified_at: new Date().toISOString(),
        });
      }

      return {
        brokerId: broker.id,
        brokerName: broker.name,
        method: 'browser_search',
        success: true,
        found,
      };
    } catch (err) {
      return {
        brokerId: broker.id,
        brokerName: broker.name,
        method: 'browser_search',
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
