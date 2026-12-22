// No imports: Sentry loads this before `Sentry.init`, so nothing here may be able to throw while loading.
export const FIREBASE_EMAIL_LINK_QUERY_KEYS = [
  'mode',
  'oobCode',
  'apiKey',
  'lang',
  'continueUrl',
  'oobLink',
] as const
