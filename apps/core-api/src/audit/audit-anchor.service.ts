import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AUDIT_ANCHOR_STORE,
  AuditAnchorExistsError,
  type AuditAnchorStore,
} from './audit-anchor.store.js';
import type { AuditAnchorStatus } from './dto/audit-integrity-response.dto.js';

export type AuditAnchorState = {
  anchorStatus: AuditAnchorStatus;
  anchoredAt: string | null;
};

type Comparison = { state: AuditAnchorState; chainIndex: number };

const NONE: AuditAnchorState = { anchorStatus: 'NONE', anchoredAt: null };

/**
 * AUT-2668: the chain head is also written to an append-only target outside the database, per tenant and with a
 * timestamp. The check compares the stored chain against the newest anchor, so a recomputed chain shows up.
 * Writes happen only as part of the integrity check, never on a schedule of their own.
 */
@Injectable()
export class AuditAnchorService {
  private readonly logger = new Logger(AuditAnchorService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUDIT_ANCHOR_STORE)
    private readonly store: AuditAnchorStore | null,
  ) {}

  /** Compares the stored chain with the newest anchor; never writes. */
  async compare(tenantId: string): Promise<AuditAnchorState> {
    return (await this.read(tenantId)).state;
  }

  private async read(tenantId: string): Promise<Comparison> {
    if (!this.store) return { state: NONE, chainIndex: 0 };
    try {
      const anchor = await this.store.latest(tenantId);
      if (!anchor) return { state: NONE, chainIndex: 0 };
      const entry = await this.prisma.auditLog.findFirst({
        where: { tenant_id: tenantId, chain_index: anchor.chainIndex },
        select: { hash: true },
      });
      return {
        state: {
          anchorStatus: entry?.hash === anchor.hash ? 'OK' : 'MISMATCH',
          anchoredAt: anchor.anchoredAt,
        },
        chainIndex: anchor.chainIndex,
      };
    } catch (error) {
      this.logger.warn(`Audit anchor read failed: ${String(error)}`);
      return {
        state: { anchorStatus: 'UNAVAILABLE', anchoredAt: null },
        chainIndex: 0,
      };
    }
  }

  /**
   * After a verified check: compare first, and only a chain that still matches its anchor may advance it.
   * A mismatch never produces a newer anchor.
   */
  async anchorVerifiedHead(
    tenantId: string,
    head: { index: number; hash: string | null },
  ): Promise<AuditAnchorState> {
    const { state, chainIndex: anchoredIndex } = await this.read(tenantId);
    if (
      !this.store ||
      !head.hash ||
      head.index <= anchoredIndex ||
      (state.anchorStatus !== 'OK' && state.anchorStatus !== 'NONE')
    ) {
      return state;
    }
    try {
      await this.store.append({
        tenantId,
        chainIndex: head.index,
        hash: head.hash,
        anchoredAt: new Date().toISOString(),
      });
    } catch (error) {
      if (!(error instanceof AuditAnchorExistsError)) {
        this.logger.warn(`Audit anchor write failed: ${String(error)}`);
        return { anchorStatus: 'UNAVAILABLE', anchoredAt: null };
      }
    }
    return this.compare(tenantId);
  }
}
