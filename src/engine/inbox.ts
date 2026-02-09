import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import type { ImapConfig } from '../config.js';
import type Database from 'better-sqlite3';
import { listBrokers, createInboxEvent, getRequestsForBroker, updateRequestStatus, type InboxEvent } from '../store/db.js';

interface ParsedResponse {
  brokerId: string | null;
  status: 'confirmed' | 'denied' | 'needs_action' | 'unknown';
  details: string;
}

const CONFIRM_KEYWORDS = [
  'has been processed',
  'successfully removed',
  'has been deleted',
  'removal complete',
  'opted out',
  'opt-out confirmed',
  'request has been completed',
  'no longer',
  'been removed',
  'data has been erased',
  'erasure complete',
  'request fulfilled',
  'we have removed',
  'we have deleted',
  'deletion confirmed',
];

const DENY_KEYWORDS = [
  'unable to process',
  'cannot verify',
  'request denied',
  'not eligible',
  'no records found',
  'do not have',
  'we don\'t have',
  'unable to locate',
  'no data',
  'exempt',
];

const ACTION_KEYWORDS = [
  'verify your identity',
  'confirmation link',
  'click here to confirm',
  'please verify',
  'additional information',
  'fill out',
  'complete the form',
  'verification required',
  'please respond',
  'action required',
];

function classifyResponse(subject: string, bodySnippet: string): 'confirmed' | 'denied' | 'needs_action' | 'unknown' {
  const text = `${subject} ${bodySnippet}`.toLowerCase();

  for (const kw of ACTION_KEYWORDS) {
    if (text.includes(kw)) return 'needs_action';
  }
  for (const kw of CONFIRM_KEYWORDS) {
    if (text.includes(kw)) return 'confirmed';
  }
  for (const kw of DENY_KEYWORDS) {
    if (text.includes(kw)) return 'denied';
  }

  return 'unknown';
}

export class InboxMonitor {
  private client: ImapFlow | null = null;
  private config: ImapConfig;
  private brokerDomains: Map<string, string> = new Map(); // domain -> broker_id

  constructor(config: ImapConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    this.client = new ImapFlow({
      host: this.config.host,
      port: this.config.port,
      secure: true,
      auth: {
        user: this.config.user,
        pass: this.config.pass,
      },
      logger: false,
    } as ImapFlowOptions);

    await this.client.connect();
  }

  loadBrokerDomains(db: Database.Database): void {
    const brokers = listBrokers(db);
    for (const broker of brokers) {
      if (broker.email) {
        const domain = broker.email.split('@')[1]?.toLowerCase();
        if (domain) {
          this.brokerDomains.set(domain, broker.id);
        }
      }
      if (broker.website) {
        try {
          const url = new URL(broker.website);
          const domain = url.hostname.replace(/^www\./, '').toLowerCase();
          this.brokerDomains.set(domain, broker.id);
        } catch {
          // skip invalid URLs
        }
      }
    }
  }

  private matchBrokerId(fromAddress: string): string | null {
    const domain = fromAddress.split('@')[1]?.toLowerCase();
    if (!domain) return null;

    // Direct domain match
    if (this.brokerDomains.has(domain)) {
      return this.brokerDomains.get(domain)!;
    }

    // Try stripping subdomains
    const parts = domain.split('.');
    for (let i = 1; i < parts.length - 1; i++) {
      const parentDomain = parts.slice(i).join('.');
      if (this.brokerDomains.has(parentDomain)) {
        return this.brokerDomains.get(parentDomain)!;
      }
    }

    return null;
  }

  async scanForResponses(db: Database.Database, options: {
    since?: Date;
    mailbox?: string;
    profileId?: string;
  } = {}): Promise<InboxEvent[]> {
    if (!this.client) throw new Error('Not connected');

    const mailbox = options.mailbox ?? 'INBOX';
    const since = options.since ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000); // default 90 days

    const lock = await this.client.getMailboxLock(mailbox);
    const events: InboxEvent[] = [];

    try {
      const messages = this.client.fetch(
        { since },
        { envelope: true, source: true, uid: true },
      );

      for await (const msg of messages) {
        const fromAddress = msg.envelope?.from?.[0]?.address;
        if (!fromAddress) continue;

        const brokerId = this.matchBrokerId(fromAddress);
        if (!brokerId) continue;

        // Parse the full message for better classification
        let bodySnippet = '';
        if (msg.source) {
          try {
            const parsed = await simpleParser(msg.source);
            bodySnippet = (parsed.text ?? '').slice(0, 500);
          } catch {
            // skip parse failures
          }
        }

        const subject = msg.envelope?.subject ?? '';
        const parsedStatus = classifyResponse(subject, bodySnippet);

        const eventData = {
          broker_id: brokerId,
          profile_id: options.profileId,
          from_address: fromAddress,
          subject,
          received_at: msg.envelope?.date?.toISOString() ?? undefined,
          parsed_status: parsedStatus,
          body_snippet: bodySnippet.slice(0, 200),
          raw_uid: String(msg.uid),
        };

        const eventId = createInboxEvent(db, eventData);
        const event: InboxEvent = {
          id: eventId,
          broker_id: brokerId,
          profile_id: options.profileId ?? null,
          from_address: fromAddress,
          subject,
          received_at: msg.envelope?.date?.toISOString() ?? null,
          parsed_status: parsedStatus,
          body_snippet: bodySnippet.slice(0, 200),
          raw_uid: String(msg.uid),
        };
        events.push(event);

        // Update request status if we can match it
        if (parsedStatus === 'confirmed') {
          const requests = getRequestsForBroker(db, brokerId, options.profileId);
          const sentReq = requests.find(r => r.status === 'sent');
          if (sentReq) {
            updateRequestStatus(db, sentReq.id, 'confirmed', {
              response_at: event.received_at ?? new Date().toISOString(),
              confirmed_at: new Date().toISOString(),
            });
          }
        }
      }
    } finally {
      lock.release();
    }

    return events;
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.logout();
      this.client = null;
    }
  }
}
