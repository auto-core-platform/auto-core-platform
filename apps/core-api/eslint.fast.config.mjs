// @ts-check
import tseslint from 'typescript-eslint';
import eslintConfig from './eslint.config.mjs';

/**
 * Every rule of eslint.config.mjs that needs no type information, for a quick answer while working.
 * CI runs the full config: this one is no replacement for it.
 */
export default [
  ...eslintConfig,
  tseslint.configs.disableTypeChecked,
  // A comment that switches off a type-aware rule is unused here but needed by the full config.
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
];
