import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Integration row read before any tenant context exists. Untrusted until both secrets are verified. */
export type ScannerVerificationRow = {
  id: string;
  tenant_id: string;
  access_key_hash: string;
  token_hash: string;
  hash_version: number;
  enabled_modules: string[];
  anonymous_reads: boolean;
  request_budget_per_minute: number;
  revoked_at: Date | null;
  tenant: { is_active: boolean };
};

/**
 * Reads the integration a Basic username names (ADR-0044). The username carries its tenant id, so the read is
 * tenant-scoped like every other: the caller sets the claimed tenant first, and a row of another tenant is never
 * returned. The claim is unverified until both secrets match.
 */
@Injectable()
export class ScannerLookupService {
  constructor(private readonly prisma: PrismaService) {}

  findForVerification(
    basicUsername: string,
  ): Promise<ScannerVerificationRow | null> {
    return this.prisma.scannerIntegration.findFirst({
      where: { basic_username: basicUsername },
      select: {
        id: true,
        tenant_id: true,
        access_key_hash: true,
        token_hash: true,
        hash_version: true,
        enabled_modules: true,
        anonymous_reads: true,
        request_budget_per_minute: true,
        revoked_at: true,
        tenant: { select: { is_active: true } },
      },
    });
  }
}
