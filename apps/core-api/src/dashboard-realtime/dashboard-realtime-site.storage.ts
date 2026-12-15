import { AsyncLocalStorage } from 'node:async_hooks';

type SiteScope = { siteId: string };

/**
 * AUT-2705 / ADR-0022: the site of the order a request works on. The mechanic site guard sets it, so the Prisma
 * dashboard-realtime extension can route the events of the task, line-item, media and labor writes of that request to
 * the site room instead of the tenant room (a TECH socket then only gets events of its own site).
 */
export class DashboardRealtimeSiteStorage {
  private static readonly storage = new AsyncLocalStorage<SiteScope>();

  static enter(siteId: string): void {
    this.storage.enterWith({ siteId });
  }

  static current(): string | undefined {
    return this.storage.getStore()?.siteId;
  }
}
