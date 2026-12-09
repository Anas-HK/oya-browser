/** One lint config for the whole repo: type-aware strict rules, plus size limits on server code. */
import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['**/node_modules/', 'dist/', '**/test-results/'] },
  js.configs.recommended,
  ...ts.configs.strictTypeChecked,
  ...ts.configs.stylisticTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // `value || fallback` is deliberate: an empty form field or env var means "use the fallback".
      '@typescript-eslint/prefer-nullish-coalescing': ['error', { ignorePrimitives: true }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      // node:test runs top-level tests itself; awaiting them would serialize nothing.
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'describe', 'suite'] }] },
      ],
    },
  },
  {
    files: ['server/src/**/*.ts'],
    rules: { 'max-lines-per-function': ['error', { max: 10, skipBlankLines: true, skipComments: true }] },
  },
  {
    // Portal pages keep their captured markup in one place, so their renderers may run longer.
    files: ['server/src/portals/**/*.ts', 'server/src/views/index.ts', 'server/src/app/diagnostics.ts'],
    rules: { 'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }] },
  },
  {
    // Tests read parsed JSON replies and fake network seams; `any` there is the reply's shape, not a hole in the code.
    files: ['server/tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/require-await': 'off',
    },
  },
  { files: ['**/*.js'], ...ts.configs.disableTypeChecked },
);
