import { ApiPropertyOptional } from '@nestjs/swagger';
import { PurchaseInvoiceStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { LIST_STATUS_INVALID_CONTEXT } from '../../common/validation/list-status-invalid.js';
import { PURCHASE_INVOICE_DUE_FILTERS } from '../purchase-invoice-due.js';
import type { PurchaseInvoiceDueFilter } from '../purchase-invoice-due.js';
import {
  PURCHASE_INVOICE_DOCUMENT_FILTERS,
  PURCHASE_INVOICE_HOLD_FILTERS,
} from '../purchase-invoice-list-cursor.js';
import type {
  PurchaseInvoiceDocumentFilter,
  PurchaseInvoiceHoldFilter,
} from '../purchase-invoice-list-cursor.js';

/** Filters shared by the incoming bill list, its capped count and the cursor mode. */
export class PurchaseInvoiceCountQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vendorId?: string;

  @ApiPropertyOptional({
    enum: PurchaseInvoiceStatus,
    enumName: 'PurchaseInvoiceStatus',
  })
  @IsOptional()
  @IsEnum(PurchaseInvoiceStatus, LIST_STATUS_INVALID_CONTEXT)
  status?: PurchaseInvoiceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ enum: PURCHASE_INVOICE_DUE_FILTERS })
  @IsOptional()
  @IsIn(PURCHASE_INVOICE_DUE_FILTERS)
  due?: PurchaseInvoiceDueFilter;

  @ApiPropertyOptional({ enum: PURCHASE_INVOICE_DOCUMENT_FILTERS })
  @IsOptional()
  @IsIn(PURCHASE_INVOICE_DOCUMENT_FILTERS)
  document?: PurchaseInvoiceDocumentFilter;

  @ApiPropertyOptional({ enum: PURCHASE_INVOICE_HOLD_FILTERS })
  @IsOptional()
  @IsIn(PURCHASE_INVOICE_HOLD_FILTERS)
  hold?: PurchaseInvoiceHoldFilter;
}

export class FindPurchaseInvoicesQueryDto extends PurchaseInvoiceCountQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  pageSize?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  order?: string;

  @ApiPropertyOptional({ enum: ['offset', 'cursor'] })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  pagination?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  cursor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  limit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sortField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  sortDirection?: string;
}
