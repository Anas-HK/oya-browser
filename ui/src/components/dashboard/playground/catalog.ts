/** Project showcase descriptions and verified recording assets. */
export const EXAMPLES = {
  docs: { name: 'Read a page title', description: 'Open the Oya documentation and read its title.' },
  amazon: { name: 'Amazon product search', description: 'Find a stainless steel water bottle and its listed price.' },
  zillow: { name: 'Zillow listing search', description: 'Compare two-bedroom condos in Austin under $400,000.' },
  availity: { name: 'Availity', description: 'Submit a fictional outpatient imaging request.' },
  carelon: { name: 'Carelon', description: 'Request a sinus CT for a fictional member.' },
  radmd: { name: 'RadMD', description: 'Submit a fictional knee MRI request.' },
} as const;
/** Public identifiers accepted by the showcase start route. */
export type ExampleId = keyof typeof EXAMPLES;
/** A recording uses its own preview frame and measured playback duration. */
interface Recording {
  /** Full recording, requested when the viewer opens. */ video: string;
  /** Small still from the corresponding workflow. */ poster: string;
  /** Playback length displayed on the preview. */ duration: string;
}

/** Only these workflows have recorded footage. */
export const recordings: Record<ExampleId, Recording> = {
  docs: { video: '/showcase/docs.mp4', poster: '/showcase/docs.webp', duration: '0:11' },
  amazon: { video: '/showcase/amazon.mp4', poster: '/showcase/amazon.webp', duration: '0:17' },
  zillow: { video: '/showcase/zillow.mp4', poster: '/showcase/zillow.webp', duration: '0:17' },
  availity: { video: '/prior-auth.mp4', poster: '/showcase/availity.webp', duration: '0:35' },
  carelon: { video: '/showcase/carelon.mp4', poster: '/showcase/carelon.webp', duration: '0:27' },
  radmd: { video: '/showcase/radmd.mp4', poster: '/showcase/radmd.webp', duration: '0:35' },
};

/** Gallery sections in reading order. */
export const groups = {
  'Training portals': ['availity', 'carelon', 'radmd'],
  'Web examples': ['docs', 'amazon', 'zillow'],
} satisfies Record<string, ExampleId[]>;
