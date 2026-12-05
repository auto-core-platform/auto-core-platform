import i18next, { type i18n, type TFunction } from 'i18next';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  DISPLAY_LANGUAGES,
  type DisplayLanguage,
} from './display-language.js';
import { resolveLocalesRoot } from './locales-root.js';

const NAMESPACE = 'integrations';

let instance: i18n | null = null;

function readBundle(language: DisplayLanguage): Record<string, unknown> {
  const root = resolveLocalesRoot(dirname(fileURLToPath(import.meta.url)));
  return JSON.parse(
    readFileSync(resolve(root, language, `${NAMESPACE}.json`), 'utf8'),
  ) as Record<string, unknown>;
}

function ensureInstance(): i18n {
  if (instance) {
    return instance;
  }
  const resources: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const language of DISPLAY_LANGUAGES) {
    resources[language] = { [NAMESPACE]: readBundle(language) };
  }
  instance = i18next.createInstance();
  void instance.init({
    lng: DEFAULT_DISPLAY_LANGUAGE,
    fallbackLng: DEFAULT_DISPLAY_LANGUAGE,
    supportedLngs: [...DISPLAY_LANGUAGES],
    ns: [NAMESPACE],
    defaultNS: NAMESPACE,
    resources,
    interpolation: { escapeValue: false },
    returnNull: false,
    initAsync: false,
  });
  return instance;
}

/** Translator for `locales/<lng>/integrations.json`, used for the scanner's `DisplayMessage`. */
export function createIntegrationsTranslator(
  language: DisplayLanguage,
): TFunction<typeof NAMESPACE> {
  return ensureInstance().getFixedT(language, NAMESPACE);
}
