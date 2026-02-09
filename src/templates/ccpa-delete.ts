import type { Profile } from '../store/profile.js';
import { getFullName } from '../store/profile.js';
import { buildIdentifiers } from './identifiers.js';

export function ccpaDeleteSubject(profile: Profile, brokerName: string): string {
  return `CCPA Data Deletion Request — ${getFullName(profile)}`;
}

export function ccpaDeleteBody(profile: Profile, brokerName: string): string {
  const name = getFullName(profile);
  const identifiers = buildIdentifiers(profile);

  return `To Whom It May Concern at ${brokerName},

I am writing to exercise my rights under the California Consumer Privacy Act (CCPA), specifically my right to deletion under Cal. Civ. Code §1798.105.

I hereby request that you delete all personal information you have collected about me. This request applies to all records, databases, and systems maintained by your organization, including but not limited to any data shared with or obtained from third parties.

To help you locate my records, here are my identifying details:

${identifiers}

Under CCPA §1798.105(a), you are required to delete this information and direct any service providers to delete my personal information from their records as well.

Under CCPA §1798.105(d), you must respond to this request within 45 calendar days. If you require an extension, you must notify me within the initial 45-day period.

If you do not believe you hold any personal information about me, please confirm this in writing so I may maintain records of your response.

If you require verification of my identity, please let me know what information you need and I will provide it promptly.

This request is made under penalty of perjury. I am the person identified above, or am authorized to act on their behalf.

Sincerely,
${name}
${profile.email}`;
}
