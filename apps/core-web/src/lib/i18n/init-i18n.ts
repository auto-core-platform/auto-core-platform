import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import {
  DEFAULT_UI_LANGUAGE,
  LAZY_NAMESPACES,
  PRELOAD_NAMESPACES,
  type AppNamespace,
  type UiLanguage,
} from './constants'
import { loadNamespace } from './lazy-resources'
import { applyZodLocale } from './zod-locale'
import { resolveInitialUiLanguage } from './storage'
import { syncDocumentLang } from './sync-document-lang'
import { refreshMountedFormValidations } from './form-validation-refresh'

export type InitI18nOptions = {
  language?: UiLanguage
}

/** Every namespace the app can render. A switch has to cover all of them, not only the ones loaded so far. */
const APP_NAMESPACES: readonly AppNamespace[] = [...PRELOAD_NAMESPACES, ...LAZY_NAMESPACES]

/**
 * `silent` skips the store's 'added' event. Each event re-renders every translated component, so the
 * 20-odd bundles of a language switch arriving in one burst exceeded React's nested update limit and
 * crashed the page. A bundle for a language that is not active yet is not on screen, so nothing has to
 * re-render for it; the switch itself re-renders once.
 */
async function loadBundle(language: UiLanguage, namespace: AppNamespace, silent = false): Promise<void> {
  if (!i18n.hasResourceBundle(language, namespace)) {
    const resources = await loadNamespace(language, namespace)
    i18n.addResourceBundle(language, namespace, resources, true, true, { silent })
  }
  if (import.meta.env.MODE !== 'production' && typeof document !== 'undefined') {
    const dataset = document.documentElement.dataset
    const entry = `${language}:${namespace}`
    const loaded = dataset.i18nLoaded ? dataset.i18nLoaded.split(',') : []
    if (!loaded.includes(entry)) {
      loaded.push(entry)
      dataset.i18nLoaded = loaded.join(',')
    }
  }
}

async function preloadNamespaces(language: UiLanguage): Promise<void> {
  await Promise.all(PRELOAD_NAMESPACES.map((namespace) => loadBundle(language, namespace)))
}

let resolveI18nReady: (() => void) | null = null
let i18nReadyPromise: Promise<void> | null = null

export function whenI18nReady(): Promise<void> {
  if (i18n.isInitialized) {
    return Promise.resolve()
  }
  if (!i18nReadyPromise) {
    i18nReadyPromise = new Promise<void>((resolve) => {
      resolveI18nReady = resolve
    })
  }
  return i18nReadyPromise
}

export async function initI18n(options: InitI18nOptions = {}): Promise<typeof i18n> {
  const language = options.language ?? resolveInitialUiLanguage()

  if (!i18n.isInitialized) {
    await i18n.use(initReactI18next).init({
      lng: language,
      fallbackLng: DEFAULT_UI_LANGUAGE,
      supportedLngs: ['de', 'en'],
      ns: [...PRELOAD_NAMESPACES],
      defaultNS: 'common',
      interpolation: { escapeValue: false },
      returnNull: false,
      // Lazy namespaces are added after first render; re-render on 'added' so their keys are not left raw.
      react: { useSuspense: true, bindI18nStore: 'added' },
      partialBundledLanguages: true,
      load: 'languageOnly',
    })
  } else {
    await i18n.changeLanguage(language)
  }

  await preloadNamespaces(language)
  syncDocumentLang(language)
  applyZodLocale(language)

  resolveI18nReady?.()
  resolveI18nReady = null
  i18nReadyPromise = null

  return i18n
}

function listLoadedNamespaces(forLanguage: string): AppNamespace[] {
  const bundle = i18n.services.resourceStore.data[forLanguage]
  if (!bundle) {
    return [...PRELOAD_NAMESPACES]
  }
  return Object.keys(bundle) as AppNamespace[]
}

/**
 * Adds one lazily loaded namespace. When the language changes while the bundle is in flight, the
 * bundle for the new language is loaded as well; otherwise that namespace would keep rendering the
 * fallback language (German) until the page is reloaded.
 */
export async function ensureNamespaceLoaded(namespace: AppNamespace): Promise<void> {
  const requestedLanguage = i18n.language as UiLanguage
  await loadBundle(requestedLanguage, namespace)

  const activeLanguage = i18n.language as UiLanguage
  if (activeLanguage !== requestedLanguage) {
    await loadBundle(activeLanguage, namespace)
  }
}

export async function changeUiLanguage(nextLanguage: UiLanguage): Promise<void> {
  const current = i18n.language as UiLanguage
  if (current === nextLanguage) {
    return
  }

  // Every namespace, not only the loaded ones: pages mount their bundle before rendering, so a
  // namespace that was not loaded yet would otherwise stay in the fallback language.
  const namespacesToLoad = new Set<AppNamespace>([...APP_NAMESPACES, ...listLoadedNamespaces(current)])

  await Promise.all([...namespacesToLoad].map((namespace) => loadBundle(nextLanguage, namespace, true)))

  await i18n.changeLanguage(nextLanguage)
  syncDocumentLang(nextLanguage)
  applyZodLocale(nextLanguage)
  await refreshMountedFormValidations()
}

export { i18n }
