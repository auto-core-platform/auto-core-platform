import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  billedCustomerId,
  EInvoiceArchiveReader,
  type EInvoiceParent,
  type OwnedEInvoice,
  publicationOf,
} from './e-invoice-archive.reader.js';
import { findDeliveryBlocker } from './e-invoice-delivery.policy.js';
import type { EInvoiceStatusDto } from './dto/e-invoice-document.dto.js';

function archiveState(document: OwnedEInvoice) {
  const publication = publicationOf(document);
  const artifacts = publication?.state === 'READY' ? document.artifacts : [];
  return {
    publication: publication?.state ?? 'PENDING',
    rule_id: publication?.error_code ?? null,
    kinds: artifacts.map((row) => row.kind).sort(),
    verified_at: artifacts[0]?.verified_at.toISOString() ?? null,
  };
}

const emailDeliveries = (document: OwnedEInvoice) =>
  document.dispatches
    .filter((row) => row.operation === 'EMAIL')
    .map((row) => ({
      id: row.id,
      state: row.state,
      rule_id: row.error_code,
      created_at: row.createdAt.toISOString(),
    }));

/** State, verified kinds and deliveries of one document; never a bucket, key or staged byte. */
@Injectable()
export class EInvoiceStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly archive: EInvoiceArchiveReader,
  ) {}

  async get(parent: EInvoiceParent): Promise<EInvoiceStatusDto> {
    const document = await this.archive.find(parent);
    return document ? this.describe(document) : { structured: false };
  }

  private async describe(document: OwnedEInvoice): Promise<EInvoiceStatusDto> {
    const customerId = billedCustomerId(document);
    const customer = await this.prisma.client.customer.findFirst({
      where: { id: customerId ?? '', tenant_id: document.tenant_id },
      select: { id: true, email: true },
    });
    return {
      structured: true,
      profile_code: document.profile_code,
      ...archiveState(document),
      delivery_blocker: await findDeliveryBlocker(this.prisma, {
        tenantId: document.tenant_id,
        legalEntityId: document.legal_entity_id,
        profileCode: document.profile_code,
        customerId,
      }),
      recipient_customer_id: customer?.id ?? null,
      recipient_email: customer?.email ?? null,
      deliveries: emailDeliveries(document),
    };
  }
}
