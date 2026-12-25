import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { resolveActorLabel } from '../../common/utils/actor-label.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from '../../purchase/purchase-invoice-document.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import type {
  RecordVehicleNovaStatusDto,
  VehicleNovaStatusDto,
} from './dto/vehicle-nova-status.dto.js';
import { NOVA_HISTORY_ORDER } from './vehicle-nova-status.helpers.js';

type UploadedDocument = { originalname?: string; buffer?: Buffer };

const ENTRY_INCLUDE = {
  created_by_user: {
    select: {
      firstName: true,
      lastName: true,
      employees: { select: { tenant_id: true, name: true } },
    },
  },
} as const;

/** NoVA status of a stock car at the active site: read, append a history entry, read its document. */
@Injectable()
export class VehicleNovaStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  /** The tenant id, after the car is known to stand at the active site (as on the stock detail). */
  private async assertCar(vehicleId: string): Promise<string> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
      },
      select: { id: true },
    });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    return tenantId;
  }

  async get(vehicleId: string): Promise<VehicleNovaStatusDto> {
    const tenantId = await this.assertCar(vehicleId);
    const rows = await this.prisma.vehicleNovaEntry.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
      orderBy: NOVA_HISTORY_ORDER,
      include: ENTRY_INCLUDE,
    });
    return {
      status: rows[0]?.status ?? 'UNKNOWN',
      entries: rows.map((row) => ({
        id: row.id,
        status: row.status,
        paid_on: row.paid_on?.toISOString().slice(0, 10) ?? null,
        amount: row.amount?.toFixed(2) ?? null,
        source: row.source,
        reason: row.reason,
        document_filename: row.document_filename,
        created_at: row.createdAt.toISOString(),
        created_by_name: resolveActorLabel(row.created_by_user, tenantId),
      })),
    };
  }

  async record(
    vehicleId: string,
    dto: RecordVehicleNovaStatusDto,
    file: UploadedDocument | undefined,
  ): Promise<VehicleNovaStatusDto> {
    const values = entryValues(dto, file !== undefined);
    const tenantId = await this.assertCar(vehicleId);
    const document = file
      ? await this.storeDocument(tenantId, vehicleId, file)
      : {};
    await this.prisma.vehicleNovaEntry.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        ...values,
        ...document,
        created_by_user_id:
          (await findAuditActorId(this.prisma, this.tenantContext, tenantId)) ??
          null,
      },
    });
    return this.get(vehicleId);
  }

  private async storeDocument(
    tenantId: string,
    vehicleId: string,
    file: UploadedDocument,
  ) {
    const body = file.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (!type) {
      throw new UnsupportedMediaTypeException({
        code: 'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED',
        message: 'Only PDF, JPG and PNG files are allowed',
      });
    }
    const sha256 = purchaseDocumentSha256(body);
    const key = `vehicle-nova-documents/${tenantId}/${vehicleId}/nova-${sha256}.${type.extension}`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          document_kind: 'VEHICLE_NOVA_PROOF',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
    return {
      document_storage_bucket: resolvePdfStorageBucket(),
      document_storage_key: key,
      // multer reads the multipart filename as latin1
      document_filename: sanitizePurchaseDocumentFilename(
        file.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        type.extension,
      ),
      document_content_type: type.contentType,
    };
  }

  async download(
    vehicleId: string,
    entryId: string,
  ): Promise<{ stream: Readable; filename: string; contentType: string }> {
    const tenantId = await this.assertCar(vehicleId);
    const entry = await this.prisma.vehicleNovaEntry.findFirst({
      where: { id: entryId, tenant_id: tenantId, vehicle_id: vehicleId },
    });
    if (!entry?.document_storage_key) {
      throw new NotFoundException('NoVA document not found');
    }
    const object = await this.storage.getPdfStream({
      bucket: entry.document_storage_bucket ?? undefined,
      key: entry.document_storage_key,
    });
    return {
      stream: object.stream,
      filename: entry.document_filename ?? 'document',
      contentType: entry.document_content_type ?? 'application/octet-stream',
    };
  }
}

/** Only the fields that belong to the chosen status are stored. */
function entryValues(dto: RecordVehicleNovaStatusDto, hasDocument: boolean) {
  if (hasDocument && dto.status !== 'PAID') {
    throw new BadRequestException({
      code: 'VEHICLE_NOVA_DOCUMENT_NOT_ALLOWED',
      message: 'A document belongs only to a paid NoVA',
    });
  }
  if (dto.status === 'PAID') return paidValues(dto);
  if (dto.status === 'EXEMPT') {
    if (!dto.reason) {
      throw new BadRequestException({
        code: 'VEHICLE_NOVA_REASON_REQUIRED',
        message: 'A reason is required for an exemption',
      });
    }
    return { status: dto.status, reason: dto.reason };
  }
  return { status: dto.status };
}

function paidValues(dto: RecordVehicleNovaStatusDto) {
  if (!dto.paid_on || !dto.source) {
    throw new BadRequestException({
      code: 'VEHICLE_NOVA_PAID_DETAILS_REQUIRED',
      message: 'Day and source are required for a paid NoVA',
    });
  }
  if (dto.paid_on > viennaToday()) {
    throw new BadRequestException({
      code: 'VEHICLE_NOVA_DATE_IN_FUTURE',
      message: 'The payment day must not be in the future',
    });
  }
  return {
    status: dto.status,
    paid_on: new Date(`${dto.paid_on}T00:00:00.000Z`),
    amount: dto.amount ?? null,
    source: dto.source,
  };
}
