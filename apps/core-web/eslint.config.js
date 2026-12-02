import js from '@eslint/js'
import globals from 'globals'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import i18next from 'eslint-plugin-i18next'
import reactHooks from 'eslint-plugin-react-hooks'
import { enumsI18nEslintConfig } from './eslint-enums-i18n.config.js'
import { i18nLiteralStringRule } from './eslint-i18n-shared.config.js'
import { shellI18nEslintConfig } from './eslint-shell-i18n.config.js'
import { financePurchasingI18nEslintConfig } from './eslint-finance-purchasing-i18n.config.js'
import { inventoryHrI18nEslintConfig } from './eslint-inventory-hr-i18n.config.js'
import { salesDomainI18nEslintConfig } from './eslint-sales-domain-i18n.config.js'
import { settingsI18nEslintConfig } from './eslint-settings-i18n.config.js'
import { workshopI18nEslintConfig } from './eslint-workshop-i18n.config.js'
import { tokenRatchetFiles, tokenRatchetRestrictedSyntax } from './eslint-tokens-ratchet.config.js'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

const intlRestrictedSyntax = [
  {
    selector: "MemberExpression[object.name='Intl']",
    message: 'Use @/lib/format instead of Intl (AUT-577).',
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(toLocaleString|toLocaleDateString|toLocaleTimeString|toLocaleLowerCase)$/]",
    message: 'Use @/lib/format instead of locale-specific string methods (AUT-577).',
  },
]

const intlRestrictionRules = {
  'no-restricted-syntax': ['error', ...intlRestrictedSyntax],
}

// AUT-853: forbid reading raw error/payload .message or English fallback literals in app source.
const apiErrorGuardRestrictedSyntax = [
  {
    selector:
      "MemberExpression[property.name='message'][object.name=/^(error|err|e|apiError|calculationError|payload|body|data)$/i]",
    message:
      'Use getErrorMessage(error, fallback) from @/lib/error-utils instead of reading raw error .message (AUT-853).',
  },
  {
    selector:
      "MemberExpression[property.name='message'][object.type='MemberExpression'][object.property.name=/^(error|data|payload|body)$/]",
    message:
      'Use getErrorMessage(error, fallback) from @/lib/error-utils instead of reading raw error .message (AUT-853).',
  },
  {
    selector:
      "MemberExpression[property.name='message'][object.type='TSAsExpression'][object.expression.name=/^(error|err|e|apiError|payload|body|data)$/i]",
    message:
      'Use getErrorMessage(error, fallback) from @/lib/error-utils instead of reading raw error .message (AUT-853).',
  },
  {
    selector:
      "LogicalExpression[operator=/^(\\|\\||\\?\\?)$/][right.type='Literal'][right.value=/^(Failed|Request failed|Unable to|Could not|Unknown error|An error|Something went wrong)/i]",
    message:
      'Use a translated fallback key instead of an English error literal (AUT-853).',
  },
]

const apiErrorGuardAllowlist = [
  // Inspects Vite chunk-load error strings to trigger reload recovery; never rendered.
  'src/lib/chunk-load-recovery.ts',
  // Crash boundary diagnostic display/logging only, not API error text.
  'src/components/GlobalErrorBoundary.tsx',
  // Inspects legacy grant error message string; never rendered.
  'src/auth/landing-demo-auth-session-error.ts',
  // React-hook-form FieldError messages (already localized via Zod/i18n).
  'src/components/ui/form.tsx',
  'src/features/tyre-report/TyreMeasurementForm.tsx',
  'src/features/tyre-report/TyreWheelFields.tsx',
  // getBadRequestFields extracts validation field names from body.message[] only, never rendered.
  'src/api/api-error.ts',
  // Checks internal 'stale_scope_context_response' sentinel on error.message; never rendered.
  'src/api/cursor-list.ts',
  // Maps known UPPER_SNAKE_CASE error-code constants on Error.message to German copy; never renders raw message.
  'src/api/inspection-catalogue-errors.ts',
  'src/api/inspection-import-errors.ts',
  'src/api/measurement-errors.ts',
]

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      jsxA11y.flatConfigs.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['Input'] }],
      // AUT-471: icon-only buttons and links need an accessible name (aria-label or visible text).
      // `'*'` makes custom components without children (lucide icons such as <ArrowLeft />) count as
      // unlabelled. Without it the rule assumes they render text and misses icon-only controls.
      // Form fields (input, textarea) are not checked by this rule. Their names come from <label>, and
      // label-has-associated-control only checks that each <label> has a control.
      'jsx-a11y/control-has-associated-label': [
        'error',
        {
          controlComponents: ['Button', 'Link', 'NavLink', '*'],
          ignoreElements: ['input', 'textarea'],
          // Cards and other wrappers nest the visible text deeper than the default depth of 2.
          depth: 5,
        },
      ],
      'react-refresh/only-export-components': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/incompatible-library': 'off',
      ...intlRestrictionRules,
    },
  },
  {
    files: ['src/lib/format/**/*.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  // AUT-659: token ratchet. A later no-restricted-syntax replaces the earlier one, so the Intl and API error selectors are repeated.
  {
    files: tokenRatchetFiles,
    ignores: ['**/*.{test,spec}.{ts,tsx}', 'src/components/ui/**', 'src/lib/format/**', 'src/pages/public/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...intlRestrictedSyntax,
        ...tokenRatchetRestrictedSyntax,
        ...apiErrorGuardRestrictedSyntax,
      ],
    },
  },
  {
    files: ['src/components/ui/**/*.{ts,tsx}', 'src/pages/public/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...intlRestrictedSyntax, ...apiErrorGuardRestrictedSyntax],
    },
  },
  {
    files: apiErrorGuardAllowlist.filter((f) => f !== 'src/components/ui/form.tsx'),
    rules: {
      'no-restricted-syntax': ['error', ...intlRestrictedSyntax, ...tokenRatchetRestrictedSyntax],
    },
  },
  {
    files: ['src/components/ui/form.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...intlRestrictedSyntax],
    },
  },
  // AUT-578 / AUT-584: error on hard-coded UI strings everywhere (strict domain overrides below).
  {
    files: ['**/*.{ts,tsx}'],
    ignores: [
      '**/*.{test,spec}.{ts,tsx}',
      'e2e/**',
      'src/api/generated/**',
      'dist/**',
      'dist-e2e/**',
    ],
    plugins: {
      i18next,
    },
    rules: {
      'i18next/no-literal-string': i18nLiteralStringRule[1],
    },
  },
  shellI18nEslintConfig,
  enumsI18nEslintConfig,
  workshopI18nEslintConfig,
  salesDomainI18nEslintConfig,
  financePurchasingI18nEslintConfig,
  inventoryHrI18nEslintConfig,
  settingsI18nEslintConfig,
])
