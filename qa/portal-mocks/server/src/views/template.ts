/**
 * HTML templates in `templates/`. A `{{slot}}` is HTML-escaped unless its value is
 * wrapped in `markup()`, so a forgotten escape cannot inject into a page.
 */
import { readFileSync } from 'node:fs';
import { esc } from '../core/http.ts';

/** Every file in `templates/`, so a typo in a name fails the type check. */
export type TemplateName =
  | 'availity-home'
  | 'availity-login'
  | 'availity-request'
  | 'carelon-new-order'
  | 'carelon-username'
  | 'case-detail'
  | 'inbox'
  | 'radmd-request';

/** Markup this server built itself, inserted without escaping. */
export class Markup {
  /** The trusted HTML. */
  readonly html: string;
  /** Wrap a fragment; prefer the `markup()` helper. */
  constructor(html: string) {
    this.html = html;
  }
}

/** Mark a fragment of server-built HTML as safe to insert as-is. */
export const markup = (html: string) => new Markup(html);

/** Templates never change while the server runs, so each file is read once. */
const cache = new Map<TemplateName, string>();

/** The template's source text. */
function source(name: TemplateName): string {
  let text = cache.get(name);
  if (text === undefined)
    cache.set(name, (text = readFileSync(new URL(`templates/${name}.html`, import.meta.url), 'utf8')));
  return text;
}

/** Fill every slot of a template. A slot without a value is a bug, so it throws. */
export function renderTemplate(name: TemplateName, values: Record<string, string | Markup>): string {
  return source(name).replace(/\{\{(\w+)\}\}/g, (_match, slot: string) => {
    if (!Object.hasOwn(values, slot)) throw new Error(`Template ${name} has no value for {{${slot}}}`);
    const value = values[slot];
    return value instanceof Markup ? value.html : esc(value);
  });
}
