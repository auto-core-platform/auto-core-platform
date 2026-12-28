import { ApiProperty } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';

/** Open and overdue payables of one supplier (AUT-1841). Amounts are 2-decimal strings. */
export class VendorPayablesDto {
  @ApiProperty({
    description:
      'Open amount of all posted bills minus the open supplier credit; negative = credit balance',
  })
  open_amount!: string;

  @ApiProperty({ description: 'Part of the open amount past its due date' })
  overdue_amount!: string;

  @ApiProperty()
  open_count!: number;

  @ApiProperty()
  overdue_count!: number;

  @ApiProperty({
    description: 'Supplier credit not yet offset, already subtracted',
  })
  credit_amount!: string;
}

export class VendorPayablesRowDto extends VendorPayablesDto {
  @ApiProperty()
  vendor_id!: string;
}

export class VendorInvoiceRowDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  invoice_number!: string | null;

  @ApiProperty()
  vendor_invoice_number!: string;

  @ApiProperty({ enum: ['DRAFT', 'POSTED', 'PAID', 'CANCELLED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  invoice_date!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  due_date!: string;

  @ApiProperty({ description: 'Decimal string' })
  total_amount!: string;

  @ApiProperty({
    description: 'Decimal string; 0.00 unless the bill is posted',
  })
  open_amount!: string;

  @ApiProperty()
  is_overdue!: boolean;
}

export class VendorInvoicePageDto {
  @ApiProperty({ type: [VendorInvoiceRowDto] })
  data!: VendorInvoiceRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;

  @ApiProperty({
    description:
      'Gross sum of the booked bills of all pages of the filtered list',
  })
  total_amount_sum!: string;
}
