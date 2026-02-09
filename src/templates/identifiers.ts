import type { Profile } from '../store/profile.js';
import { getFullName, getFullAddress, getAllNameVariants, getAllAddresses } from '../store/profile.js';

export function buildIdentifiers(profile: Profile): string {
  const lines: string[] = [];

  lines.push(`Full Name: ${getFullName(profile)}`);

  // Name variants (maiden, nicknames, former names)
  if (profile.nameVariants && profile.nameVariants.length > 0) {
    lines.push(`Name variants: ${profile.nameVariants.join(', ')}`);
  }

  lines.push(`Email: ${profile.email}`);

  // Additional emails
  if (profile.additionalEmails && profile.additionalEmails.length > 0) {
    lines.push(`Additional email addresses: ${profile.additionalEmails.join(', ')}`);
  }

  if (profile.phone) {
    lines.push(`Phone: ${profile.phone}`);
  }

  // Additional phones
  if (profile.additionalPhones && profile.additionalPhones.length > 0) {
    lines.push(`Additional phone numbers: ${profile.additionalPhones.join(', ')}`);
  }

  // Addresses
  if (profile.addresses && profile.addresses.length > 0) {
    const primary = profile.addresses[0];
    const primaryStr = getFullAddress(primary);
    if (primaryStr) {
      const label = primary.label ? ` (${primary.label})` : '';
      lines.push(`Address${label}: ${primaryStr}`);
    }

    // Additional addresses
    for (let i = 1; i < profile.addresses.length; i++) {
      const addr = profile.addresses[i];
      const addrStr = getFullAddress(addr);
      if (addrStr) {
        const label = addr.label ? ` (${addr.label})` : '';
        lines.push(`Former address${label}: ${addrStr}`);
      }
    }
  }

  if (profile.dateOfBirth) {
    lines.push(`Date of Birth: ${profile.dateOfBirth}`);
  }

  return lines.join('\n');
}
