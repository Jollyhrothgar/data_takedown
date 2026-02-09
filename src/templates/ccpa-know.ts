import type { Profile } from '../store/profile.js';
import { getFullName } from '../store/profile.js';
import { buildIdentifiers } from './identifiers.js';

export function ccpaKnowSubject(profile: Profile, brokerName: string): string {
  return `CCPA Right to Know Request — ${getFullName(profile)}`;
}

export function ccpaKnowBody(profile: Profile, brokerName: string): string {
  const name = getFullName(profile);
  const identifiers = buildIdentifiers(profile);

  return `To Whom It May Concern at ${brokerName},

I am writing to exercise my right to know under the California Consumer Privacy Act (CCPA), specifically Cal. Civ. Code §1798.110.

Under §1798.110(a), I request that you disclose to me:

1. The categories of personal information you have collected about me
2. The categories of sources from which my personal information was collected
3. The business or commercial purpose for collecting or selling my personal information
4. The categories of third parties with whom you share my personal information
5. The specific pieces of personal information you have collected about me

To help you locate my records:

${identifiers}

Under §1798.110(b), you must respond to this request within 45 calendar days. If you require an extension, you must notify me within the initial 45-day period.

If you do not hold any personal information about me, please confirm this in writing.

This request is made under penalty of perjury. I am the person identified above.

Sincerely,
${name}
${profile.email}`;
}
