import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type SupplierEInvoiceReceipt,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import type { EInvoiceFile } from '../e-invoice-archive.reader.js';
import {
  archiveSupplierFile,
  readSupplierOriginal,
  readSupplierXml,
  sha256Of,
  type SupplierMediaType,
  XML_MEDIA_TYPE,
} from './supplier-e-invoice-archive.js';
import { SupplierEInvoiceCheckService } from './supplier-e-invoice-check.service.js';
import {
  checkSupplierUpload,
  supplierFilename,
  type SupplierUpload,
} from './supplier-e-invoice-upload.js';
import type {
  SupplierEInvoiceReceiptDto,
  SupplierEInvoiceUploadResponseDto,
  SupplierEInvoiceUploadResultDto,
} from './supplier-e-invoice.dto.js';
import {
  RECEIPT_INCLUDE,
  type ReceiptWithEvidence,
  toReceiptView,
} from './supplier-e-invoice.view.js';

const NOT_STORED_CODE = 'SUPPLIER_E_INVOICE_NOT_STORED';

type Upload = {
  tenantId: string;
  legalEntityId: string;
  userId: string;
  filename: string;
  mediaType: SupplierMediaType;
  body: Buffer;
  sha256: string;
};

/**
 * Receives supplier e-invoices (AUT-4301, ADR-0054 section 8). The original is archived before it
 * is read. Nothing here creates a purchase bill, posts, pays or changes a vendor.
 */
@Injectable()
export class SupplierEInvoiceService {
  private readonly logger = new Logger(SupplierEInvoiceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
    private readonly audit: AuditService,
    private readonly checks: SupplierEInvoiceCheckService,
  ) {}

  async receive(
    legalEntityId: string,
    files: SupplierUpload[],
  ): Promise<SupplierEInvoiceUploadResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const companies = await this.authorizedCompanyIds(tenantId);
    if (!companies.includes(legalEntityId)) {
      throw new NotFoundException('Legal entity not found');
    }
    if (files.length === 0) {
      throw new BadRequestException({
        code: 'SUPPLIER_E_INVOICE_FILES_REQUIRED',
        message: 'Choose at least one PDF or XML file.',
      });
    }
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const results: SupplierEInvoiceUploadResultDto[] = [];
    // One after the other: each PDF starts its own process.
    for (const file of files) {
      const filename = supplierFilename(file);
      const checked = checkSupplierUpload(file);
      results.push(
        'errorCode' in checked
          ? { filename, outcome: 'REJECTED', errorCode: checked.errorCode }
          : await this.receiveFile({
              tenantId,
              legalEntityId,
              userId,
              filename,
              mediaType: checked.mediaType,
              body: file.buffer,
              sha256: sha256Of(file.buffer),
            }),
      );
    }
    return { results };
  }

  async get(id: string): Promise<SupplierEInvoiceReceiptDto> {
    return toReceiptView(await this.requireReceipt(id));
  }

  /** Repeats a check that has no result yet, from the archived bytes. */
  async revalidate(id: string): Promise<SupplierEInvoiceReceiptDto> {
    const receipt = await this.requireReceipt(id);
    if (receipt.status !== 'VALIDATION_PENDING') {
      throw new ConflictException({
        code: 'SUPPLIER_E_INVOICE_ALREADY_CHECKED',
        message: 'This e-invoice has already been checked.',
      });
    }
    const original = await readSupplierOriginal(this.storage, receipt);
    await this.checks.check(receipt, original);
    return this.get(id);
  }

  async downloadOriginal(id: string): Promise<EInvoiceFile> {
    const receipt = await this.requireReceipt(id);
    return {
      filename: receipt.filename,
      contentType: receipt.media_type,
      body: await readSupplierOriginal(this.storage, receipt),
    };
  }

  async downloadXml(id: string): Promise<EInvoiceFile> {
    const receipt = await this.requireReceipt(id);
    const body = await readSupplierXml(this.storage, receipt);
    if (!body) {
      throw new NotFoundException({
        code: 'SUPPLIER_E_INVOICE_XML_MISSING',
        message: 'This file contains no e-invoice XML.',
      });
    }
    return {
      filename: `${receipt.filename.replace(/\.[^.]*$/, '')}.xml`,
      contentType: XML_MEDIA_TYPE,
      body,
    };
  }

  private async receiveFile(
    upload: Upload,
  ): Promise<SupplierEInvoiceUploadResultDto> {
    const { filename } = upload;
    let receipt = await this.findByDigest(upload);
    if (receipt) return this.duplicate(filename, receipt);
    try {
      receipt = await this.store(upload);
    } catch (error) {
      // A parallel upload of the same file was first.
      const first = isUniqueViolation(error)
        ? await this.findByDigest(upload)
        : null;
      if (first) return this.duplicate(filename, first);
      this.logger.error(
        `Supplier e-invoice upload was not stored: ${errorName(error)}`,
      );
      return { filename, outcome: 'REJECTED', errorCode: NOT_STORED_CODE };
    }
    try {
      await this.checks.check(receipt, upload.body);
    } catch (error) {
      // The original is safe and the receipt stays pending, so the check can be repeated.
      this.logger.error(
        `Supplier e-invoice ${receipt.id} was not checked: ${errorName(error)}`,
      );
    }
    return {
      filename,
      outcome: 'RECEIVED',
      receipt: await this.view(receipt),
    };
  }

  /** The archived object comes first: a receipt never exists without its original. */
  private async store(upload: Upload): Promise<SupplierEInvoiceReceipt> {
    const owner = {
      tenant_id: upload.tenantId,
      legal_entity_id: upload.legalEntityId,
      sha256: upload.sha256,
    };
    const archived = await archiveSupplierFile(
      this.storage,
      owner,
      'ORIGINAL',
      upload.mediaType,
      upload.body,
    );
    return this.prisma.supplierEInvoiceReceipt.create({
      data: {
        ...owner,
        filename: upload.filename,
        media_type: upload.mediaType,
        size_bytes: archived.sizeBytes,
        storage_bucket: archived.bucket,
        storage_key: archived.key,
        storage_generation: archived.generation,
        uploaded_by_user_id: upload.userId,
      },
    });
  }

  private findByDigest(
    upload: Upload,
  ): Promise<SupplierEInvoiceReceipt | null> {
    return this.prisma.supplierEInvoiceReceipt.findFirst({
      where: {
        tenant_id: upload.tenantId,
        legal_entity_id: upload.legalEntityId,
        sha256: upload.sha256,
      },
    });
  }

  private async duplicate(
    filename: string,
    receipt: SupplierEInvoiceReceipt,
  ): Promise<SupplierEInvoiceUploadResultDto> {
    await this.audit.recordTenantMutation({
      entityType: 'SupplierEInvoiceReceipt',
      entityId: receipt.id,
      action: AuditLogAction.UPDATE,
      after: { event: 'REPEATED_UPLOAD' },
    });
    return {
      filename,
      outcome: 'DUPLICATE',
      receipt: await this.view(receipt),
    };
  }

  private async view({
    id,
    tenant_id,
  }: SupplierEInvoiceReceipt): Promise<SupplierEInvoiceReceiptDto> {
    return toReceiptView(
      await this.prisma.supplierEInvoiceReceipt.findFirstOrThrow({
        where: { id, tenant_id },
        include: RECEIPT_INCLUDE,
      }),
    );
  }

  /** A receipt of another tenant or company does not exist for the caller. */
  private async requireReceipt(id: string): Promise<ReceiptWithEvidence> {
    const tenantId = await this.tenantContext.getTenantId();
    const receipt = await this.prisma.supplierEInvoiceReceipt.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        legal_entity_id: { in: await this.authorizedCompanyIds(tenantId) },
      },
      include: RECEIPT_INCLUDE,
    });
    if (!receipt) throw new NotFoundException('Supplier e-invoice not found');
    return receipt;
  }

  private async authorizedCompanyIds(tenantId: string): Promise<string[]> {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: siteIds } },
      select: { legal_entity_id: true },
    });
    return [...new Set(sites.map((site) => site.legal_entity_id))];
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Messages can quote the file, so only the kind of error is logged. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}
