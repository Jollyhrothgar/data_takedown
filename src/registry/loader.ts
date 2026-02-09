import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { parse as parseYaml } from 'yaml';
import type { Broker } from '../store/db.js';
import { upsertBroker } from '../store/db.js';
import type Database from 'better-sqlite3';

interface EraserBroker {
  id: string;
  name: string;
  email?: string;
  website?: string;
  opt_out_url?: string;
  region?: string;
  category?: string;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeBroker(raw: EraserBroker, source: string): Broker {
  const hasOptOut = !!raw.opt_out_url;
  const hasEmail = !!raw.email;

  let method = 'email';
  if (hasOptOut && !hasEmail) method = 'web_form';
  else if (hasOptOut && hasEmail) method = 'hybrid';

  let priority = 'normal';
  if (raw.category === 'people-search') priority = 'high';
  else if (raw.category === 'background-check') priority = 'high';

  return {
    id: raw.id || slugify(raw.name),
    name: raw.name,
    category: raw.category ?? null,
    priority,
    method,
    opt_out_url: raw.opt_out_url ?? null,
    email: raw.email ?? null,
    website: raw.website ?? null,
    region: raw.region ?? 'us',
    instructions: null,
    required_fields: null,
    source,
  };
}

export function loadEraserBrokers(yamlPath: string): Broker[] {
  const content = readFileSync(yamlPath, 'utf-8');
  const data = parseYaml(content) as { brokers: EraserBroker[] };

  if (!data?.brokers || !Array.isArray(data.brokers)) {
    throw new Error(`Invalid broker YAML format: expected { brokers: [...] }`);
  }

  return data.brokers.map(b => normalizeBroker(b, 'eraser'));
}

export function importBrokersToDb(db: Database.Database, brokers: Broker[]): { imported: number; skipped: number } {
  let imported = 0;
  let skipped = 0;

  const insertMany = db.transaction((brokerList: Broker[]) => {
    for (const broker of brokerList) {
      try {
        upsertBroker(db, broker);
        imported++;
      } catch (err) {
        skipped++;
      }
    }
  });

  insertMany(brokers);
  return { imported, skipped };
}

export function loadAllBrokerFiles(brokersDir: string): Broker[] {
  const files = readdirSync(brokersDir).filter(f => f.endsWith('.yaml') || f.endsWith('.yml'));
  const allBrokers: Broker[] = [];

  for (const file of files) {
    const path = resolve(brokersDir, file);
    try {
      const brokers = loadEraserBrokers(path);
      allBrokers.push(...brokers);
    } catch {
      // Skip malformed files
    }
  }

  return allBrokers;
}
