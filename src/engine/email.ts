import { createTransport, type Transporter } from 'nodemailer';
import type { SmtpConfig } from '../config.js';
import type { Profile } from '../store/profile.js';
import type { Broker } from '../store/db.js';
import { createRequest, updateRequestStatus } from '../store/db.js';
import { ccpaDeleteSubject, ccpaDeleteBody } from '../templates/ccpa-delete.js';
import { gdprDeleteSubject, gdprDeleteBody } from '../templates/gdpr.js';
import { ccpaKnowSubject, ccpaKnowBody } from '../templates/ccpa-know.js';
import type Database from 'better-sqlite3';

export type TemplateName = 'ccpa_delete' | 'ccpa_know' | 'gdpr';

interface EmailResult {
  brokerId: string;
  brokerName: string;
  success: boolean;
  messageId?: string;
  error?: string;
}

function getTemplate(template: TemplateName): {
  subject: (profile: Profile, brokerName: string) => string;
  body: (profile: Profile, brokerName: string) => string;
} {
  switch (template) {
    case 'ccpa_delete':
      return { subject: ccpaDeleteSubject, body: ccpaDeleteBody };
    case 'ccpa_know':
      return { subject: ccpaKnowSubject, body: ccpaKnowBody };
    case 'gdpr':
      return { subject: gdprDeleteSubject, body: gdprDeleteBody };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export class EmailEngine {
  private transporter: Transporter;
  private from: string;
  private rateLimitMs: number;

  constructor(smtpConfig: SmtpConfig, from: string, rateLimitMs: number = 5000) {
    this.transporter = createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.port === 465,
      auth: {
        user: smtpConfig.user,
        pass: smtpConfig.pass,
      },
    });
    this.from = from;
    this.rateLimitMs = rateLimitMs;
  }

  async verify(): Promise<boolean> {
    try {
      await this.transporter.verify();
      return true;
    } catch {
      return false;
    }
  }

  async sendOne(
    db: Database.Database,
    broker: Broker,
    profile: Profile,
    template: TemplateName,
    dryRun: boolean = false,
  ): Promise<EmailResult> {
    if (!broker.email) {
      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: false,
        error: 'No email address',
      };
    }

    const tmpl = getTemplate(template);
    const subject = tmpl.subject(profile, broker.name);
    const body = tmpl.body(profile, broker.name);

    if (dryRun) {
      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: true,
        messageId: 'dry-run',
      };
    }

    // Create request record before sending
    const requestId = createRequest(db, {
      broker_id: broker.id,
      profile_id: profile.id,
      method: 'email',
      template,
      status: 'pending',
    });

    try {
      const info = await this.transporter.sendMail({
        from: this.from,
        to: broker.email,
        subject,
        text: body,
      });

      const messageId = info.messageId;
      const sentAt = new Date().toISOString();

      updateRequestStatus(db, requestId, 'sent', {
        message_id: messageId,
        sent_at: sentAt,
      });

      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: true,
        messageId,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);

      updateRequestStatus(db, requestId, 'failed', {
        error: errorMsg,
      });

      return {
        brokerId: broker.id,
        brokerName: broker.name,
        success: false,
        error: errorMsg,
      };
    }
  }

  async sendBatch(
    db: Database.Database,
    brokers: Broker[],
    profile: Profile,
    template: TemplateName,
    options: {
      dryRun?: boolean;
      batchSize?: number;
      onProgress?: (result: EmailResult, index: number, total: number) => void;
    } = {},
  ): Promise<EmailResult[]> {
    const { dryRun = false, batchSize, onProgress } = options;
    const results: EmailResult[] = [];
    const toSend = batchSize ? brokers.slice(0, batchSize) : brokers;

    for (let i = 0; i < toSend.length; i++) {
      const broker = toSend[i];
      const result = await this.sendOne(db, broker, profile, template, dryRun);
      results.push(result);

      onProgress?.(result, i, toSend.length);

      // Rate limit between sends (skip for dry runs)
      if (!dryRun && i < toSend.length - 1) {
        await sleep(this.rateLimitMs);
      }
    }

    return results;
  }

  async close(): Promise<void> {
    this.transporter.close();
  }
}
