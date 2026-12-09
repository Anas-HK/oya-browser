/** Render trusted markup fragments; each call site escapes user-controlled values with esc(). */
import { templateSource } from './template-repository.ts';
/** Substitute explicit slots only; templates cannot execute JavaScript. */
export function renderTemplate(name: string, values: Record<string, unknown>): string {
  return templateSource(name).replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`Missing template value: ${key}`);
    return String(values[key] ?? '');
  });
}
