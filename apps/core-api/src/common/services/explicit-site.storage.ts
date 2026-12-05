import { AsyncLocalStorage } from 'node:async_hooks';

const explicitSiteStorage = new AsyncLocalStorage<{
  readonly siteId: string;
}>();

/**
 * Runs `fn` with an explicit site (ADR-0044 section 2). Both site context services
 * resolve this site instead of the session's `active_site_id`, and the ledger's
 * authorized sites narrow to it. Nothing is persisted: the user's stored active
 * site is never written, and the value is scoped to this async call chain, so a
 * parallel request never sees it.
 */
export function runWithExplicitSite<T>(siteId: string, fn: () => T): T {
  return explicitSiteStorage.run({ siteId }, fn);
}

export function getExplicitSiteId(): string | undefined {
  return explicitSiteStorage.getStore()?.siteId;
}
