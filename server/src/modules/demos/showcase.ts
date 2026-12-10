/** Public examples run under project ownership, using fictional portal data and read-only website searches. */
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { DEMOS, runData } from './cases.ts';

/** Each public website task has a fixed destination and a read-only outcome. */
const tasks: Record<string, string> = {
  docs: 'Open https://oyabrowser.com/docs and report the title of that page.',
  amazon:
    'Open https://www.amazon.com, find a stainless steel water bottle and report its name, price and product link.',
  zillow:
    'Open https://www.zillow.com and list up to three two-bedroom condos in Austin, Texas under $400,000, cheapest first, with prices and links.',
};

/** Only mock authorization workflows can use the isolated training entry. */
const portals = new Set(['availity', 'carelon', 'radmd']);

/** A public portal task can only use its training workspace and supplied fictional case values. */
const training = `Open {{start}}. Stay in this Showcase training workspace. Stop if asked to sign in or leave it.
Use the fictional case supplied here to complete one {{portal}} training request.
Find {{patient_first}} {{patient_last}}, {{patient_dob}}, {{member_id}}, payer {{payer}}.
Use organization {{organization}}, provider {{provider_npi}}, facility {{facility_npi}}, CPT {{cpt}}, ICD {{icd}}, date {{service_date}}.
Use the supplied contact details and clinical answers. Attach {{clinical_notes}} when prompted. Review and submit this fictional request once.
Report its confirmation reference and status.`;

/** Build the run from known cases without opening a profile credential store. */
export function showcaseTask(id: string) {
  if (Object.hasOwn(tasks, id)) return websiteTask(id);
  if (!portals.has(id)) throw new HttpError(Status.NOT_FOUND, 'Unknown showcase example.');
  const demo = DEMOS[id];
  const start = new URL('/showcase/start', demo.start).href;
  return { origin: new URL(start).origin, prompt: training, data: { ...runData(demo), start } };
}

/** Public website searches stop on a redirect away from the original site. */
function websiteTask(id: string) {
  const start = id === 'docs' ? 'https://oyabrowser.com/docs' : DEMOS[id].start;
  return {
    origin: new URL(start).origin,
    prompt: tasks[id] + ' Stop at any sign-in or verification request.',
    data: {},
  };
}
