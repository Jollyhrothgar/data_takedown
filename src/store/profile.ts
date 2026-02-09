import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync, unlinkSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { z } from 'zod';

const SERVICE_NAME = 'data-takedown';
const INDEX_ACCOUNT = '__profile_index__';

// Lazy-loaded keyring types
type EntryClass = typeof import('@napi-rs/keyring').Entry;
type FindCredentialsFn = typeof import('@napi-rs/keyring').findCredentials;

let _Entry: EntryClass | null = null;
let _findCredentials: FindCredentialsFn | null = null;
let _keyringReady = false;

export async function initKeyring(): Promise<boolean> {
  if (_keyringReady) return _Entry !== null;
  _keyringReady = true;
  try {
    const mod = await import('@napi-rs/keyring');
    _Entry = mod.Entry;
    _findCredentials = mod.findCredentials;
    // Smoke test
    try {
      new _Entry(SERVICE_NAME, '__test__').getPassword();
    } catch {
      // getPassword throwing for "not found" is fine — means backend works
    }
    return true;
  } catch {
    _Entry = null;
    _findCredentials = null;
    return false;
  }
}

export const AddressSchema = z.object({
  street: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zip: z.string().optional(),
  country: z.string().default('US'),
  label: z.string().optional(),
});

export type Address = z.infer<typeof AddressSchema>;

export const ProfileSchema = z.object({
  id: z.string().min(1),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  middleName: z.string().optional(),
  nameVariants: z.array(z.string()).optional(),
  email: z.string().email(),
  additionalEmails: z.array(z.string().email()).optional(),
  phone: z.string().optional(),
  additionalPhones: z.array(z.string()).optional(),
  addresses: z.array(AddressSchema).optional(),
  dateOfBirth: z.string().optional(),
});

export type Profile = z.infer<typeof ProfileSchema>;

// --- Storage paths ---

function fallbackDir(dataDir: string): string {
  return resolve(dataDir, 'profiles');
}

function fallbackPath(dataDir: string, profileId: string): string {
  return resolve(fallbackDir(dataDir), `${profileId}.json`);
}

function activeProfilePath(dataDir: string): string {
  return resolve(dataDir, 'active-profile.txt');
}

function keyringAvailable(): boolean {
  return _Entry !== null;
}

// --- Keyring helpers ---

function krGet(account: string): string | null {
  if (!_Entry) return null;
  try {
    return new _Entry(SERVICE_NAME, account).getPassword();
  } catch {
    return null;
  }
}

function krSet(account: string, value: string): void {
  if (!_Entry) return;
  new _Entry(SERVICE_NAME, account).setPassword(value);
}

function krDelete(account: string): void {
  if (!_Entry) return;
  try {
    new _Entry(SERVICE_NAME, account).deletePassword();
  } catch { /* not found */ }
}

// --- CRUD operations ---

export function saveProfile(dataDir: string, profile: Profile): void {
  const json = JSON.stringify(profile, null, 2);

  if (keyringAvailable()) {
    krSet(profile.id, json);
    // Maintain an index of profile IDs
    const ids = listProfileIds(dataDir);
    if (!ids.includes(profile.id)) {
      ids.push(profile.id);
      krSet(INDEX_ACCOUNT, JSON.stringify(ids));
    }
  } else {
    const dir = fallbackDir(dataDir);
    mkdirSync(dir, { recursive: true });
    const path = fallbackPath(dataDir, profile.id);
    writeFileSync(path, json + '\n');
    chmodSync(path, 0o600);
  }
}

export function loadProfile(dataDir: string, profileId?: string): Profile | null {
  const id = profileId ?? resolveProfileId(dataDir);
  if (!id) return null;

  let raw: string | null = null;

  if (keyringAvailable()) {
    raw = krGet(id);
  } else {
    const path = fallbackPath(dataDir, id);
    if (existsSync(path)) {
      raw = readFileSync(path, 'utf-8');
    }
  }

  if (!raw) return null;

  const parsed = JSON.parse(raw);
  const result = ProfileSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Invalid profile "${id}": ${result.error.message}`);
  }
  return result.data;
}

export function deleteProfile(dataDir: string, profileId: string): boolean {
  if (keyringAvailable()) {
    krDelete(profileId);
    const ids = listProfileIds(dataDir).filter(id => id !== profileId);
    krSet(INDEX_ACCOUNT, JSON.stringify(ids));
    return true;
  } else {
    const path = fallbackPath(dataDir, profileId);
    if (existsSync(path)) {
      unlinkSync(path);
      return true;
    }
    return false;
  }
}

export function listProfileIds(dataDir: string): string[] {
  if (keyringAvailable()) {
    const raw = krGet(INDEX_ACCOUNT);
    if (!raw) return [];
    try {
      return JSON.parse(raw) as string[];
    } catch {
      return [];
    }
  } else {
    const dir = fallbackDir(dataDir);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => f.replace(/\.json$/, ''));
  }
}

export function listProfiles(dataDir: string): Profile[] {
  const ids = listProfileIds(dataDir);
  const profiles: Profile[] = [];
  for (const id of ids) {
    const p = loadProfile(dataDir, id);
    if (p) profiles.push(p);
  }
  return profiles;
}

export function profileExists(dataDir: string, profileId?: string): boolean {
  if (profileId) {
    return loadProfile(dataDir, profileId) !== null;
  }
  return listProfileIds(dataDir).length > 0;
}

// --- Active profile ---

export function getActiveProfileId(dataDir: string): string | null {
  const path = activeProfilePath(dataDir);
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf-8').trim() || null;
}

export function setActiveProfileId(dataDir: string, profileId: string): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(activeProfilePath(dataDir), profileId + '\n');
}

/**
 * Resolve which profile ID to use:
 * 1. Explicit profileId argument (from --profile flag)
 * 2. Active profile from data/active-profile.txt
 * 3. If exactly one profile exists, use it
 * 4. null (caller should error)
 */
export function resolveProfileId(dataDir: string, explicitId?: string): string | null {
  if (explicitId) return explicitId;

  const activeId = getActiveProfileId(dataDir);
  if (activeId) return activeId;

  const ids = listProfileIds(dataDir);
  if (ids.length === 1) return ids[0];

  return null;
}

// --- Helper functions ---

export function getFullName(profile: Profile): string {
  if (profile.middleName) {
    return `${profile.firstName} ${profile.middleName} ${profile.lastName}`;
  }
  return `${profile.firstName} ${profile.lastName}`;
}

export function getFullAddress(address: Address): string {
  const parts = [address.street, address.city, address.state, address.zip, address.country].filter(Boolean);
  return parts.join(', ');
}

export function getPrimaryAddress(profile: Profile): string {
  if (!profile.addresses || profile.addresses.length === 0) return '';
  return getFullAddress(profile.addresses[0]);
}

export function getAllNameVariants(profile: Profile): string[] {
  const names = [getFullName(profile)];
  if (profile.nameVariants) {
    names.push(...profile.nameVariants);
  }
  return names;
}

export function getAllAddresses(profile: Profile): string[] {
  if (!profile.addresses) return [];
  return profile.addresses.map(a => getFullAddress(a));
}

export function isKeyringAvailable(): boolean {
  return keyringAvailable();
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
