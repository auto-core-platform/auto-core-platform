import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { VehicleOrderSignature } from '@prisma/client';
import type { Readable } from 'node:stream';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
} from '../../purchase/purchase-invoice-document.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import { fromDay } from './vehicle-order.rules.js';
import {
  changedMeanwhile,
  VehicleOrderService,
} from './vehicle-order.service.js';
import type { VehicleOrderDetailDto } from './vehicle-order.dto.js';

function readSignedPdf(body: Buffer | undefined) {
  assertPurchaseDocument(body);
  if (detectPurchaseDocumentType(body)?.extension !== 'pdf') {
    throw new UnsupportedMediaTypeException({
      code: 'VEHICLE_ORDER_DOCUMENT_NOT_PDF',
      message: 'The signed order must be a PDF.',
    });
  }
  return { body, sha256: purchaseDocumentSha256(body) };
}

/** AUT-4548: the signed orders of a customer order. A new signature adds a version. */
@Injectable()
export class VehicleOrderDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly orders: VehicleOrderService,
    private readonly storage: PdfStorage,
  ) {}

  /** Stores the signed PDF; price, customer and configuration are locked from then on. */
  async upload(
    id: string,
    signedOn: string,
    file: Buffer | undefined,
  ): Promise<VehicleOrderDetailDto> {
    const { body, sha256 } = readSignedPdf(file);
    const tenantId = await this.tenantContext.getTenantId();
    const { current, customerId } = await this.orders.findCustomerOrder(id);
    if (current.signature_state === VehicleOrderSignature.SIGNED) {
      throw new ConflictException({
        code: 'VEHICLE_ORDER_ALREADY_SIGNED',
        message: 'The order is signed. Open it again with a reason first.',
      });
    }
    await this.assertNotInFuture(tenantId, id, signedOn);
    const key = `vehicle-order-documents/${tenantId}/${id}/${sha256}.pdf`;
    await this.publish(key, body, tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          customer_id: customerId,
          signature_state: current.signature_state,
        },
        data: {
          signature_state: VehicleOrderSignature.SIGNED,
          contract_date: fromDay(signedOn),
        },
      });
      if (result.count === 0) throw changedMeanwhile();
      const latest = await tx.vehicleOrderDocument.aggregate({
        where: { tenant_id: tenantId, vehicle_order_id: id },
        _max: { version: true },
      });
      await tx.vehicleOrderDocument.create({
        data: {
          tenant_id: tenantId,
          vehicle_order_id: id,
          customer_id: customerId,
          version: (latest._max.version ?? 0) + 1,
          storage_bucket: resolvePdfStorageBucket(),
          storage_key: key,
          sha256,
          size_bytes: body.length,
          signed_on: fromDay(signedOn),
          actor_user_id: await findAuditActorId(
            tx,
            this.tenantContext,
            tenantId,
          ),
        },
      });
    });
    return this.orders.findOne(id);
  }

  async download(
    id: string,
    documentId: string,
  ): Promise<{ stream: Readable; filename: string; contentType: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const document = await this.prisma.vehicleOrderDocument.findFirst({
      where: {
        id: documentId,
        tenant_id: tenantId,
        vehicle_order_id: id,
        order: { is: { tenant_id: tenantId, site_id: { in: siteIds } } },
      },
      select: {
        version: true,
        storage_bucket: true,
        storage_key: true,
        order: { select: { order_number: true } },
      },
    });
    if (!document)
      throw new NotFoundException({
        code: 'VEHICLE_ORDER_SIGNED_DOCUMENT_NOT_FOUND',
        message: 'Signed order not found',
      });
    const object = await this.storage.getPdfStream({
      bucket: document.storage_bucket ?? undefined,
      key: document.storage_key,
    });
    return {
      stream: object.stream,
      filename: `${document.order.order_number}-v${document.version}.pdf`,
      contentType: 'application/pdf',
    };
  }

  private async assertNotInFuture(
    tenantId: string,
    id: string,
    signedOn: string,
  ): Promise<void> {
    const order = await this.prisma.vehicleOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select: { site_id: true },
    });
    if (signedOn > (await this.orders.today(tenantId, order.site_id))) {
      throw new BadRequestException({
        code: 'VEHICLE_ORDER_SIGNING_DATE_IN_FUTURE',
        message: 'The signing date must not lie in the future.',
      });
    }
  }

  private async publish(
    key: string,
    body: Buffer,
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: 'application/pdf',
        customMetadata: {
          tenant_id: tenantId,
          vehicle_order_id: orderId,
          document_kind: 'VEHICLE_ORDER_SIGNED',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
  }
}
