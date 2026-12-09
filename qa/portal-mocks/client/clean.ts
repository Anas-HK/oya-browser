// Delete everything setup.ts and run.ts created: the mock profiles and their saved playbooks.
import './env.ts';
import { Oya } from '@oya-ai/browser';
import { PORTALS, playbookName, profileName } from './cases.ts';

const oya = new Oya();
const portals = Object.keys(PORTALS);
const names = portals.map(profileName);
const playbooks = portals.map(playbookName);

for (const profile of (await oya.profiles.list()).filter((p) => names.includes(p.name))) {
  await oya.profiles.remove(profile.id);
  console.log(`removed profile ${profile.name}`);
}
for (const playbook of (await oya.playbooks.list()).filter((p) => playbooks.includes(p.name))) {
  if (playbook.draft) await oya.playbooks.remove(`${playbook.name}:draft`); // a fix left by an auto-healed replay
  await oya.playbooks.remove(playbook.name);
  console.log(`removed playbook ${playbook.name}`);
}
