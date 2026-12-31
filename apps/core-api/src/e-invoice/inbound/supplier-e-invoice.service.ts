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
import { findActiveBillOfReceipt } from '../../purchase/purchase-invoice-e-invoice.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import type { EInvoiceFile } from '../e-invoice-archive.reader.js';
import { SupplierEInvoiceAccess } from './supplier-e-invoice-access.js';
import {
  archiveSupplierFile,
  readSupplierOriginal,
  readSupplierXml,
  sha256Of,
  type SupplierMediaType,
  XML_MEDIA_TYPE,
} from './supplier-e-invoice-archive.js';
import { SupplierEInvoiceCheckService } from './supplier-e-invoice-check.service.js';
import { SupplierEInvoiceDraftService } from './supplier-e-invoice-draft.service.js';
import { alreadyUsed } from './supplier-e-invoice-errors.js';
import { loadEInvoiceRelations } from './supplier-e-invoice-relations.js';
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
import { toReceiptView } from './supplier-e-invoice.view.js';

const NOT_STORED_CODE = 'SUPPLIER_E_INVOICE_NOT_STORED';
/** A check starts a process and asks the validator, so one file is not checked again and again. */
const RECHECK_PAUSE_MS = 60_000;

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
 * is read. Nothing here posts, pays or changes a vendor.
 */
@Injectable()
export class SupplierEInvoiceService {
  private readonly logger = new Logger(SupplierEInvoiceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly access: SupplierEInvoiceAccess,
    private readonly storage: PdfStorage,
    private readonly audit: AuditService,
    private readonly checks: SupplierEInvoiceCheckService,
    private readonly drafts: SupplierEInvoiceDraftService,
  ) {}

  async receive(
    legalEntityId: string,
    files: SupplierUpload[],
  ): Promise<SupplierEInvoiceUploadResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const companies = await this.access.authorizedCompanyIds(tenantId);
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
    // One after the other: each file starts its own process.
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

  /** `vendorId`: the warnings and confirmations for this vendor instead of the suggested one. */
  async get(
    id: string,
    vendorId?: string,
  ): Promise<SupplierEInvoiceReceiptDto> {
    const receipt = await this.access.requireReceipt(id);
    return toReceiptView(
      receipt,
      await loadEInvoiceRelations(this.prisma, receipt, vendorId),
    );
  }

  /** Repeats a check from the archived bytes, unless it already found a valid invoice. */
  async revalidate(id: string): Promise<SupplierEInvoiceReceiptDto> {
    const receipt = await this.access.requireReceipt(id);
    if (await findActiveBillOfReceipt(this.prisma, receipt.tenant_id, id)) {
      throw alreadyUsed();
    }
    // A receipt from before AUT-4302 is valid, but its lines were never read.
    if (receipt.status === 'VALID' && receipt.content !== null) {
      throw new ConflictException({
        code: 'SUPPLIER_E_INVOICE_ALREADY_CHECKED',
        message: 'This e-invoice has already been checked.',
      });
    }
    await this.claimRecheck(receipt);
    const original = await readSupplierOriginal(this.storage, receipt);
    await this.runCheck(receipt, original);
    return this.get(id);
  }

  /** The original is safe, so a check that fails can be repeated; the receipt keeps its status. */
  private async runCheck(
    receipt: SupplierEInvoiceReceipt,
    original: Buffer,
  ): Promise<void> {
    try {
      await this.checks.check(receipt, original);
    } catch (error) {
      this.logger.error(
        `Supplier e-invoice ${receipt.id} was not checked: ${errorName(error)}`,
      );
      return;
    }
    await this.drafts.createAutomatically(receipt.id);
  }

  private async claimRecheck({
    id,
    tenant_id,
  }: SupplierEInvoiceReceipt): Promise<void> {
    const now = new Date();
    const claimed = await this.prisma.supplierEInvoiceReceipt.updateMany({
      where: {
        id,
        tenant_id,
        OR: [
          { last_check_at: null },
          { last_check_at: { lt: new Date(now.getTime() - RECHECK_PAUSE_MS) } },
        ],
      },
      data: { last_check_at: now },
    });
    if (claimed.count === 0) {
      throw new ConflictException({
        code: 'SUPPLIER_E_INVOICE_CHECK_TOO_SOON',
        message: 'This e-invoice was checked a moment ago.',
      });
    }
    await this.recordEvent(id, 'CHECK_REPEATED');
  }

  private recordEvent(
    receiptId: string,
    event: 'CHECK_REPEATED' | 'REPEATED_UPLOAD',
  ): Promise<void> {
    return this.audit.recordTenantMutation({
      entityType: 'SupplierEInvoiceReceipt',
      entityId: receiptId,
      action: AuditLogAction.UPDATE,
      after: { event },
    });
  }

  async downloadOriginal(id: string): Promise<EInvoiceFile> {
    const receipt = await this.access.requireReceipt(id);
    return {
      filename: receipt.filename,
      contentType: receipt.media_type,
      body: await readSupplierOriginal(this.storage, receipt),
    };
  }

  async downloadXml(id: string): Promise<EInvoiceFile> {
    const receipt = await this.access.requireReceipt(id);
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
    await this.runCheck(receipt, upload.body);
    return {
      filename,
      outcome: 'RECEIVED',
      receipt: await this.get(receipt.id),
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
    await this.recordEvent(receipt.id, 'REPEATED_UPLOAD');
    await this.drafts.createAutomatically(receipt.id);
    return {
      filename,
      outcome: 'DUPLICATE',
      receipt: await this.get(receipt.id),
    };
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
