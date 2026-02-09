import type { Profile } from '../store/profile.js';
import { getFullName } from '../store/profile.js';
import { buildIdentifiers } from './identifiers.js';

export function gdprDeleteSubject(profile: Profile, brokerName: string): string {
  return `GDPR Erasure Request (Article 17) — ${getFullName(profile)}`;
}

export function gdprDeleteBody(profile: Profile, brokerName: string): string {
  const name = getFullName(profile);
  const identifiers = buildIdentifiers(profile);

  return `To the Data Protection Officer at ${brokerName},

I am writing to exercise my right to erasure ("right to be forgotten") as provided by Article 17 of the General Data Protection Regulation (GDPR), Regulation (EU) 2016/679.

I hereby request that you erase all personal data you hold about me without undue delay. This includes any data obtained directly from me, derived from my activity, or obtained from third-party sources.

To help you locate my records:

${identifiers}

Under Article 17(1) of the GDPR, I request erasure on the following grounds:
- The personal data is no longer necessary for the purposes for which it was collected (Art. 17(1)(a))
- I withdraw my consent on which the processing is based (Art. 17(1)(b))
- I object to the processing pursuant to Article 21(1) and there are no overriding legitimate grounds (Art. 17(1)(c))

Under Article 17(2), where you have made the personal data public, I request that you take reasonable steps to inform other controllers processing this data that I have requested erasure of any links to, or copies of, that personal data.

Under Article 12(3) of the GDPR, you must respond to this request without undue delay and in any event within one month of receipt. If you require an extension, you must notify me within the initial one-month period and provide reasons for the delay.

If you deny this request, please provide the specific legal basis for your refusal as required by Article 12(4), along with information about your supervisory authority and my right to lodge a complaint.

Sincerely,
${name}
${profile.email}`;
}
