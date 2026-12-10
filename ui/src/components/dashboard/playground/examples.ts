/** The four starting documents are shared by the editor, Play and the standalone exporter. */
import { useState } from 'react';
import { STARTER } from './constants';

/** Display order also defines keyboard navigation. */
export const EXAMPLES = ['Getting started', 'CDP', 'Playbook', 'Full example'] as const;
/** Stable key for a draft and its corresponding execution. */
export type Example = (typeof EXAMPLES)[number];
/** Initial programs contain only operations the editor and full-file export both support. */
export const EXAMPLE_SOURCES: Record<Example, string> = {
  'Getting started': STARTER,
  CDP: `// Inspect the protocol spoken by this browser.
const version = await cdp.version();
console.log(version.product, version.protocolVersion);`,
  Playbook: `// Replay a one-step navigation workflow. No saved playbook is required.
const url = "https://oyabrowser.com/docs";
const result = await playbook.navigate(url);
console.log(result);

const pages = await browser.tabs();
console.log(pages);`,
  'Full example': `const url = "https://oyabrowser.com/docs";
const id = await browser.openTab(url);
const page = await waitForTab(id);
console.log("Page", page);

const version = await cdp.version();
console.log("CDP", version);

const pages = await browser.tabs();
console.log("Open tabs", pages);`,
};

/** Keep each project's edited examples across ordinary dashboard navigation. */
export function useExamples() {
  const [selected, select] = useState<Example>('Getting started');
  const [drafts, setDrafts] = useState(EXAMPLE_SOURCES);
  const edit = (source: string) => setDrafts((previous) => ({ ...previous, [selected]: source }));
  return { selected, select, source: drafts[selected], edit };
}
