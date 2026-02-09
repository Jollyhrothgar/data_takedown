import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { resolve } from 'path';

export interface Broker {
  id: string;
  name: string;
  category: string | null;
  priority: string;
  method: string;
  opt_out_url: string | null;
  email: string | null;
  website: string | null;
  region: string;
  instructions: string | null;
  required_fields: string | null;
  source: string | null;
}

export interface Request {
  id: number;
  broker_id: string;
  profile_id: string;
  method: string;
  template: string | null;
  status: string;
  message_id: string | null;
  sent_at: string | null;
  response_at: string | null;
  confirmed_at: string | null;
  verified_at: string | null;
  error: string | null;
  notes: string | null;
  screenshot_path: string | null;
}

export interface Verification {
  id: number;
  broker_id: string;
  profile_id: string;
  request_id: number | null;
  method: string | null;
  checked_at: string;
  found: number;
  response: string | null;
  notes: string | null;
  screenshot_path: string | null;
}

export interface InboxEvent {
  id: number;
  broker_id: string | null;
  profile_id: string | null;
  from_address: string | null;
  subject: string | null;
  received_at: string | null;
  parsed_status: string | null;
  body_snippet: string | null;
  raw_uid: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS brokers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  priority TEXT DEFAULT 'normal',
  method TEXT DEFAULT 'email',
  opt_out_url TEXT,
  email TEXT,
  website TEXT,
  region TEXT DEFAULT 'us',
  instructions TEXT,
  required_fields TEXT,
  source TEXT
);

CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  broker_id TEXT NOT NULL REFERENCES brokers(id),
  profile_id TEXT NOT NULL DEFAULT 'default',
  method TEXT NOT NULL,
  template TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  message_id TEXT,
  sent_at TEXT,
  response_at TEXT,
  confirmed_at TEXT,
  verified_at TEXT,
  error TEXT,
  notes TEXT,
  screenshot_path TEXT
);

CREATE TABLE IF NOT EXISTS verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  broker_id TEXT NOT NULL REFERENCES brokers(id),
  profile_id TEXT NOT NULL DEFAULT 'default',
  request_id INTEGER REFERENCES requests(id),
  method TEXT,
  checked_at TEXT DEFAULT (datetime('now')),
  found INTEGER NOT NULL DEFAULT 0,
  response TEXT,
  notes TEXT,
  screenshot_path TEXT
);

CREATE TABLE IF NOT EXISTS inbox_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  broker_id TEXT REFERENCES brokers(id),
  profile_id TEXT,
  from_address TEXT,
  subject TEXT,
  received_at TEXT,
  parsed_status TEXT,
  body_snippet TEXT,
  raw_uid TEXT
);

CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY
);

CREATE INDEX IF NOT EXISTS idx_requests_broker ON requests(broker_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS idx_requests_profile ON requests(profile_id);
CREATE INDEX IF NOT EXISTS idx_inbox_broker ON inbox_events(broker_id);
CREATE INDEX IF NOT EXISTS idx_inbox_profile ON inbox_events(profile_id);
CREATE INDEX IF NOT EXISTS idx_verifications_broker ON verifications(broker_id);
CREATE INDEX IF NOT EXISTS idx_verifications_profile ON verifications(profile_id);
`;

function getSchemaVersion(db: Database.Database): number {
  try {
    const row = db.prepare('SELECT MAX(version) as v FROM schema_version').get() as { v: number | null } | undefined;
    return row?.v ?? 0;
  } catch {
    return 0;
  }
}

function runMigrations(db: Database.Database): void {
  const version = getSchemaVersion(db);

  if (version < 1) {
    // Migration 1: Add profile_id columns to existing tables
    const hasProfileIdInRequests = db.prepare(
      "SELECT COUNT(*) as cnt FROM pragma_table_info('requests') WHERE name = 'profile_id'"
    ).get() as { cnt: number };

    if (hasProfileIdInRequests.cnt === 0) {
      db.exec("ALTER TABLE requests ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'default'");
      db.exec("CREATE INDEX IF NOT EXISTS idx_requests_profile ON requests(profile_id)");
    }

    const hasProfileIdInVerifications = db.prepare(
      "SELECT COUNT(*) as cnt FROM pragma_table_info('verifications') WHERE name = 'profile_id'"
    ).get() as { cnt: number };

    if (hasProfileIdInVerifications.cnt === 0) {
      db.exec("ALTER TABLE verifications ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'default'");
      db.exec("CREATE INDEX IF NOT EXISTS idx_verifications_profile ON verifications(profile_id)");
    }

    const hasProfileIdInInbox = db.prepare(
      "SELECT COUNT(*) as cnt FROM pragma_table_info('inbox_events') WHERE name = 'profile_id'"
    ).get() as { cnt: number };

    if (hasProfileIdInInbox.cnt === 0) {
      db.exec('ALTER TABLE inbox_events ADD COLUMN profile_id TEXT');
      db.exec("CREATE INDEX IF NOT EXISTS idx_inbox_profile ON inbox_events(profile_id)");
    }

    // Create schema_version table if it doesn't exist
    db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    db.prepare('INSERT OR REPLACE INTO schema_version (version) VALUES (?)').run(1);
  }
}

let _db: Database.Database | null = null;

export function getDb(dataDir: string): Database.Database {
  if (_db) return _db;

  mkdirSync(dataDir, { recursive: true });
  const dbPath = resolve(dataDir, 'takedown.db');
  _db = new Database(dbPath);
  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');
  _db.exec(SCHEMA);
  runMigrations(_db);
  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

// Broker queries
export function upsertBroker(db: Database.Database, broker: Broker): void {
  db.prepare(`
    INSERT INTO brokers (id, name, category, priority, method, opt_out_url, email, website, region, instructions, required_fields, source)
    VALUES (@id, @name, @category, @priority, @method, @opt_out_url, @email, @website, @region, @instructions, @required_fields, @source)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = COALESCE(excluded.category, brokers.category),
      priority = COALESCE(excluded.priority, brokers.priority),
      method = COALESCE(excluded.method, brokers.method),
      opt_out_url = COALESCE(excluded.opt_out_url, brokers.opt_out_url),
      email = COALESCE(excluded.email, brokers.email),
      website = COALESCE(excluded.website, brokers.website),
      region = COALESCE(excluded.region, brokers.region),
      instructions = COALESCE(excluded.instructions, brokers.instructions),
      required_fields = COALESCE(excluded.required_fields, brokers.required_fields),
      source = COALESCE(excluded.source, brokers.source)
  `).run(broker);
}

export function getBroker(db: Database.Database, id: string): Broker | undefined {
  return db.prepare('SELECT * FROM brokers WHERE id = ?').get(id) as Broker | undefined;
}

export function listBrokers(db: Database.Database, filters?: {
  category?: string;
  priority?: string;
  method?: string;
}): Broker[] {
  let query = 'SELECT * FROM brokers WHERE 1=1';
  const params: Record<string, string> = {};

  if (filters?.category) {
    query += ' AND category = @category';
    params.category = filters.category;
  }
  if (filters?.priority) {
    query += ' AND priority = @priority';
    params.priority = filters.priority;
  }
  if (filters?.method) {
    query += ' AND method = @method';
    params.method = filters.method;
  }

  query += ' ORDER BY priority DESC, name ASC';
  return db.prepare(query).all(params) as Broker[];
}

export function countBrokers(db: Database.Database): number {
  return (db.prepare('SELECT COUNT(*) as count FROM brokers').get() as { count: number }).count;
}

// Request queries
export function createRequest(db: Database.Database, req: {
  broker_id: string;
  profile_id: string;
  method: string;
  template?: string;
  status?: string;
  message_id?: string;
  sent_at?: string;
}): number {
  const result = db.prepare(`
    INSERT INTO requests (broker_id, profile_id, method, template, status, message_id, sent_at)
    VALUES (@broker_id, @profile_id, @method, @template, @status, @message_id, @sent_at)
  `).run({
    broker_id: req.broker_id,
    profile_id: req.profile_id,
    method: req.method,
    template: req.template ?? null,
    status: req.status ?? 'pending',
    message_id: req.message_id ?? null,
    sent_at: req.sent_at ?? null,
  });
  return Number(result.lastInsertRowid);
}

export function updateRequestStatus(db: Database.Database, id: number, status: string, extra?: {
  error?: string;
  message_id?: string;
  sent_at?: string;
  response_at?: string;
  confirmed_at?: string;
  verified_at?: string;
  screenshot_path?: string;
}): void {
  let query = 'UPDATE requests SET status = @status';
  const params: Record<string, string | number | null> = { id, status };

  if (extra?.error !== undefined) { query += ', error = @error'; params.error = extra.error; }
  if (extra?.message_id) { query += ', message_id = @message_id'; params.message_id = extra.message_id; }
  if (extra?.sent_at) { query += ', sent_at = @sent_at'; params.sent_at = extra.sent_at; }
  if (extra?.response_at) { query += ', response_at = @response_at'; params.response_at = extra.response_at; }
  if (extra?.confirmed_at) { query += ', confirmed_at = @confirmed_at'; params.confirmed_at = extra.confirmed_at; }
  if (extra?.verified_at) { query += ', verified_at = @verified_at'; params.verified_at = extra.verified_at; }
  if (extra?.screenshot_path) { query += ', screenshot_path = @screenshot_path'; params.screenshot_path = extra.screenshot_path; }

  query += ' WHERE id = @id';
  db.prepare(query).run(params);
}

export function getRequestsForBroker(db: Database.Database, brokerId: string, profileId?: string): Request[] {
  if (profileId) {
    return db.prepare('SELECT * FROM requests WHERE broker_id = ? AND profile_id = ? ORDER BY id DESC').all(brokerId, profileId) as Request[];
  }
  return db.prepare('SELECT * FROM requests WHERE broker_id = ? ORDER BY id DESC').all(brokerId) as Request[];
}

export function getLatestRequest(db: Database.Database, brokerId: string, profileId?: string): Request | undefined {
  if (profileId) {
    return db.prepare('SELECT * FROM requests WHERE broker_id = ? AND profile_id = ? ORDER BY id DESC LIMIT 1').get(brokerId, profileId) as Request | undefined;
  }
  return db.prepare('SELECT * FROM requests WHERE broker_id = ? ORDER BY id DESC LIMIT 1').get(brokerId) as Request | undefined;
}

export function getStatusCounts(db: Database.Database, profileId?: string): Record<string, number> {
  const query = profileId
    ? 'SELECT status, COUNT(*) as count FROM requests WHERE profile_id = ? GROUP BY status'
    : 'SELECT status, COUNT(*) as count FROM requests GROUP BY status';
  const rows = (profileId
    ? db.prepare(query).all(profileId)
    : db.prepare(query).all()
  ) as { status: string; count: number }[];
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.status] = row.count;
  }
  return counts;
}

export function getRecentRequests(db: Database.Database, limit: number = 20, profileId?: string): (Request & { broker_name: string })[] {
  if (profileId) {
    return db.prepare(`
      SELECT r.*, b.name as broker_name
      FROM requests r
      JOIN brokers b ON r.broker_id = b.id
      WHERE r.profile_id = ?
      ORDER BY r.id DESC
      LIMIT ?
    `).all(profileId, limit) as (Request & { broker_name: string })[];
  }
  return db.prepare(`
    SELECT r.*, b.name as broker_name
    FROM requests r
    JOIN brokers b ON r.broker_id = b.id
    ORDER BY r.id DESC
    LIMIT ?
  `).all(limit) as (Request & { broker_name: string })[];
}

export function getBrokersWithoutRequests(db: Database.Database, profileId?: string, method?: string): Broker[] {
  let query: string;
  const params: (string | undefined)[] = [];

  if (profileId) {
    query = `
      SELECT b.* FROM brokers b
      LEFT JOIN requests r ON b.id = r.broker_id AND r.profile_id = ?
      WHERE r.id IS NULL
    `;
    params.push(profileId);
  } else {
    query = `
      SELECT b.* FROM brokers b
      LEFT JOIN requests r ON b.id = r.broker_id
      WHERE r.id IS NULL
    `;
  }

  if (method) {
    query += ' AND b.method = ?';
    params.push(method);
  }
  query += ' ORDER BY b.priority DESC, b.name ASC';
  return db.prepare(query).all(...params) as Broker[];
}

export function getRequestCountByProfile(db: Database.Database): Record<string, number> {
  const rows = db.prepare(
    'SELECT profile_id, COUNT(*) as count FROM requests GROUP BY profile_id'
  ).all() as { profile_id: string; count: number }[];
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.profile_id] = row.count;
  }
  return counts;
}

// Verification queries
export function createVerification(db: Database.Database, v: {
  broker_id: string;
  profile_id: string;
  request_id?: number;
  method?: string;
  found: number;
  response?: string;
  notes?: string;
  screenshot_path?: string;
}): number {
  const result = db.prepare(`
    INSERT INTO verifications (broker_id, profile_id, request_id, method, found, response, notes, screenshot_path)
    VALUES (@broker_id, @profile_id, @request_id, @method, @found, @response, @notes, @screenshot_path)
  `).run({
    broker_id: v.broker_id,
    profile_id: v.profile_id,
    request_id: v.request_id ?? null,
    method: v.method ?? null,
    found: v.found,
    response: v.response ?? null,
    notes: v.notes ?? null,
    screenshot_path: v.screenshot_path ?? null,
  });
  return Number(result.lastInsertRowid);
}

// Inbox event queries
export function createInboxEvent(db: Database.Database, event: {
  broker_id?: string;
  profile_id?: string;
  from_address?: string;
  subject?: string;
  received_at?: string;
  parsed_status?: string;
  body_snippet?: string;
  raw_uid?: string;
}): number {
  const result = db.prepare(`
    INSERT INTO inbox_events (broker_id, profile_id, from_address, subject, received_at, parsed_status, body_snippet, raw_uid)
    VALUES (@broker_id, @profile_id, @from_address, @subject, @received_at, @parsed_status, @body_snippet, @raw_uid)
  `).run({
    broker_id: event.broker_id ?? null,
    profile_id: event.profile_id ?? null,
    from_address: event.from_address ?? null,
    subject: event.subject ?? null,
    received_at: event.received_at ?? null,
    parsed_status: event.parsed_status ?? null,
    body_snippet: event.body_snippet ?? null,
    raw_uid: event.raw_uid ?? null,
  });
  return Number(result.lastInsertRowid);
}

export function getInboxEvents(db: Database.Database, brokerId?: string, profileId?: string, limit: number = 50): InboxEvent[] {
  if (brokerId && profileId) {
    return db.prepare('SELECT * FROM inbox_events WHERE broker_id = ? AND profile_id = ? ORDER BY id DESC LIMIT ?').all(brokerId, profileId, limit) as InboxEvent[];
  }
  if (brokerId) {
    return db.prepare('SELECT * FROM inbox_events WHERE broker_id = ? ORDER BY id DESC LIMIT ?').all(brokerId, limit) as InboxEvent[];
  }
  if (profileId) {
    return db.prepare('SELECT * FROM inbox_events WHERE profile_id = ? ORDER BY id DESC LIMIT ?').all(profileId, limit) as InboxEvent[];
  }
  return db.prepare('SELECT * FROM inbox_events ORDER BY id DESC LIMIT ?').all(limit) as InboxEvent[];
}
