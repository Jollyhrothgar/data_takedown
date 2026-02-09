import { config as dotenvConfig } from 'dotenv';
import { resolve } from 'path';

dotenvConfig();

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

export interface ImapConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

export interface Config {
  smtp: SmtpConfig;
  imap: ImapConfig;
  anthropicApiKey: string;
  emailFrom: string;
  emailRateLimitMs: number;
  emailBatchSize: number;
  dataDir: string;
  brokersDir: string;
}

function env(key: string, fallback?: string): string {
  const val = process.env[key] ?? fallback;
  if (val === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return val;
}

function envInt(key: string, fallback: number): number {
  const val = process.env[key];
  return val ? parseInt(val, 10) : fallback;
}

const PROJECT_ROOT = resolve(import.meta.dirname, '..');

export function loadConfig(partial?: boolean): Config {
  return {
    smtp: {
      host: partial ? (process.env.SMTP_HOST ?? '') : env('SMTP_HOST'),
      port: envInt('SMTP_PORT', 587),
      user: partial ? (process.env.SMTP_USER ?? '') : env('SMTP_USER'),
      pass: partial ? (process.env.SMTP_PASS ?? '') : env('SMTP_PASS'),
    },
    imap: {
      host: partial ? (process.env.IMAP_HOST ?? '') : env('IMAP_HOST', ''),
      port: envInt('IMAP_PORT', 993),
      user: partial ? (process.env.IMAP_USER ?? '') : env('IMAP_USER', ''),
      pass: partial ? (process.env.IMAP_PASS ?? '') : env('IMAP_PASS', ''),
    },
    anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
    emailFrom: partial ? (process.env.EMAIL_FROM ?? '') : env('EMAIL_FROM'),
    emailRateLimitMs: envInt('EMAIL_RATE_LIMIT_MS', 5000),
    emailBatchSize: envInt('EMAIL_BATCH_SIZE', 50),
    dataDir: resolve(PROJECT_ROOT, 'data'),
    brokersDir: resolve(PROJECT_ROOT, 'brokers'),
  };
}
