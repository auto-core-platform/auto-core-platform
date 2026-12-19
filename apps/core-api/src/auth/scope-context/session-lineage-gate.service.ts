import { Injectable, UnauthorizedException } from '@nestjs/common';
import { EndedSessionLineageService } from './ended-session-lineage.service.js';
import { readScopeContextHmacSecrets } from './scope-context-secret.js';

/** An active result may be stale by this long on another instance; a local logout invalidates at once. */
export const SESSION_LINEAGE_ACTIVE_TTL_MS = 10_000;
/** An ended lineage stays ended, so it is kept until the cache is trimmed. */
const SESSION_LINEAGE_ENDED_TTL_MS = 5 * 60_000;
const SESSION_LINEAGE_CACHE_MAX_ENTRIES = 10_000;

type CacheEntry = { ended: boolean; expiresAt: number };

/**
 * AUT-2746: every bearer authentication (REST, MCP, socket handshake) rejects an ID token whose sign-in lineage was
 * ended by a logout. The lookup is cached per tenant and sign-in, so a cache hit costs one map read.
 */
@Injectable()
export class SessionLineageGate {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<boolean>>();
  private configured = false;

  constructor(private readonly lineages: EndedSessionLineageService) {}

  async assertNotEnded(
    tenantId: string,
    principalSub: string,
    authTimeSeconds: number | undefined,
  ): Promise<void> {
    if (authTimeSeconds === undefined || !this.isConfigured()) {
      // Without the secret no logout can have recorded a lineage (logout answers 503 first).
      return;
    }
    const key = `${tenantId}\u0000${principalSub}\u0000${authTimeSeconds}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      this.throwIfEnded(cached.ended);
      return;
    }
    this.throwIfEnded(
      await this.load(key, tenantId, principalSub, authTimeSeconds),
    );
  }

  /** Called by logout: the user's next request must read the database, and an ended lineage is remembered at once. */
  markEnded(
    memberships: ReadonlyArray<{ tenantId: string }>,
    principalSub: string,
    authTimeSeconds: number,
  ): void {
    // A lookup that started before the ended row was written must neither be joined nor overwrite the result.
    this.invalidateUser(principalSub);
    for (const { tenantId } of memberships) {
      this.store(
        `${tenantId}\u0000${principalSub}\u0000${authTimeSeconds}`,
        true,
      );
    }
  }

  private invalidateUser(principalSub: string): void {
    for (const key of this.cache.keys()) {
      if (key.split('\u0000')[1] === principalSub) {
        this.cache.delete(key);
      }
    }
    for (const key of this.inFlight.keys()) {
      if (key.split('\u0000')[1] === principalSub) {
        this.inFlight.delete(key);
      }
    }
  }

  private load(
    key: string,
    tenantId: string,
    principalSub: string,
    authTimeSeconds: number,
  ): Promise<boolean> {
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }
    const lookup = this.lineages
      .isLineageEndedForAuthentication(tenantId, principalSub, authTimeSeconds)
      .then((ended) => {
        this.store(key, ended);
        return ended;
      })
      .finally(() => {
        if (this.inFlight.get(key) === lookup) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, lookup);
    return lookup;
  }

  private store(key: string, ended: boolean): void {
    const current = this.cache.get(key);
    if (!ended && current?.ended && current.expiresAt > Date.now()) {
      return;
    }
    if (this.cache.size >= SESSION_LINEAGE_CACHE_MAX_ENTRIES) {
      this.cache.clear();
    }
    this.cache.set(key, {
      ended,
      expiresAt:
        Date.now() +
        (ended ? SESSION_LINEAGE_ENDED_TTL_MS : SESSION_LINEAGE_ACTIVE_TTL_MS),
    });
  }

  private throwIfEnded(ended: boolean): void {
    if (ended) {
      throw new UnauthorizedException('Session lineage has ended.');
    }
  }

  private isConfigured(): boolean {
    if (this.configured) {
      return true;
    }
    try {
      readScopeContextHmacSecrets();
      this.configured = true;
    } catch {
      this.configured = false;
    }
    return this.configured;
  }
}
