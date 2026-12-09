// Create one profile per mock portal. Each run starts an Oya cloud browser as its portal's profile, and
// saves the portal's login on it for that run's tunnel address (session.ts). Safe to run again.
import './env.ts';
import { Oya } from '@oya-ai/browser';
import { PORTALS } from './cases.ts';
import { portalProfile } from './profile.ts';
import { saveLogin } from './login.ts';

const oya = new Oya(); // reads OYA_API_KEY and OYA_BASE_URL from .env
for (const [portal, config] of Object.entries(PORTALS)) {
  const { profile } = await portalProfile(oya, portal);
  const name = profile.name;
  // Also saved for the portal's own address, so you can use the profile on http://…mock.localhost:4400 yourself.
  const saved = await saveLogin(oya, profile.id, config, new URL(config.start).hostname);
  console.log(`${name} (${profile.id}): ${saved}`);
}
