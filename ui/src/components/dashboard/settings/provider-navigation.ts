/** The assistant builder opens project settings without embedding another editor in its form. */
import { createContext } from 'react';

/** Return focus and refresh the model catalog when the builder resumes. */
export type OpenProviderSettings = (provider: string, label: string, resume: () => void) => void;

/** Supplied by the project shell, keeping the settings destination out of individual fields. */
export const ProviderNavigation = createContext<OpenProviderSettings | null>(null);
