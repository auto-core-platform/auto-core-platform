import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  VehiclePurchaseBillDecision,
  VehiclePurchasePaymentMethod,
} from '@prisma/client';
import { PaginationMetaDto } from '../../../common/dto/paginated-response.dto.js';
import { VEHICLE_PAYABLE_STATUSES } from '../vehicle-payable.helpers.js';

export class VehiclePayableListQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'all'] })
  @IsOptional()
  @IsIn(['open', 'all'])
  status?: 'open' | 'all';

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100000)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class RecordVehiclePayablePaymentDto {
  @ApiProperty({ enum: VehiclePurchasePaymentMethod })
  @IsIn(Object.values(VehiclePurchasePaymentMethod))
  method!: VehiclePurchasePaymentMethod;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  amount!: number;

  @ApiProperty({ description: 'Calendar day YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paidAt!: string;

  @ApiPropertyOptional({ description: 'Cash only: number of the receipt' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  receiptNumber?: string;

  @ApiPropertyOptional({ description: 'Offset only: the open sales invoice' })
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelVehiclePayablePaymentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class VehiclePayableRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() purchase_number!: string;
  @ApiProperty() seller_name!: string;
  @ApiProperty({ enum: ['VENDOR', 'CUSTOMER'] }) seller_type!: string;
  @ApiProperty({ description: 'Decimal string' }) amount!: string;
  @ApiProperty({ description: 'Decimal string' }) paid_amount!: string;
  @ApiProperty({ description: 'Decimal string' }) open_amount!: string;
  @ApiProperty({
    description:
      'Decimal string: the part of the open amount owed to the seller (AUT-4601)',
  })
  seller_open_amount!: string;
  @ApiProperty({
    description: 'Decimal string: paid on a cancelled purchase, to get back',
  })
  refund_amount!: string;
  @ApiProperty({ type: String, format: 'date' }) due_date!: string;
  @ApiProperty({ enum: VEHICLE_PAYABLE_STATUSES }) status!: string;
  @ApiProperty() is_overdue!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Sale that settles a trade-in',
  })
  sale_number!: string | null;
  @ApiProperty() has_contract!: boolean;
}

export class VehiclePayableSummaryDto {
  @ApiProperty({ description: 'Decimal string' }) open_amount!: string;
  @ApiProperty() open_count!: number;
  @ApiProperty({ description: 'Decimal string' }) overdue_amount!: string;
}

export class VehiclePayablePageDto {
  @ApiProperty({ type: [VehiclePayableRowDto] })
  data!: VehiclePayableRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;

  @ApiProperty({ type: VehiclePayableSummaryDto })
  summary!: VehiclePayableSummaryDto;
}

export class VehiclePayablePaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, format: 'date' }) paid_at!: string;
  @ApiProperty({ enum: VehiclePurchasePaymentMethod }) method!: string;
  @ApiProperty({ description: 'Decimal string' }) amount!: string;
  @ApiProperty({ type: String, nullable: true }) receipt_number!: string | null;
  @ApiProperty({ type: String, nullable: true }) invoice_number!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ description: 'Paid to the bank that financed the car' })
  to_bank!: boolean;
  @ApiProperty() cancelled!: boolean;
  @ApiProperty({ type: String, nullable: true }) cancel_reason!: string | null;
}

export class VehiclePayableOffsetInvoiceDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) invoice_number!: string | null;
  @ApiProperty({ description: 'Decimal string' }) outstanding!: string;
}

export class VehiclePayableContractDto {
  @ApiProperty() filename!: string;
  @ApiProperty() contentType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty({ type: String, format: 'date-time' }) uploadedAt!: string;
}

export class VehiclePayableLoanDto {
  @ApiProperty({ description: 'False: only declared in the contract' })
  recorded!: boolean;
  @ApiProperty({ type: String, nullable: true }) bank!: string | null;
  @ApiProperty({ type: String, nullable: true })
  contract_number!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  valid_until!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Decimal string' })
  amount!: string | null;
  @ApiProperty({ description: 'Decimal string: the seller part' })
  customer_share!: string;
  @ApiProperty({ description: 'Decimal string: owed by the seller' })
  customer_owes!: string;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  bank_paid_on!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  papers_received_on!: string | null;
}

export class PayVehicleLoanDto {
  @ApiProperty({ description: 'Calendar day YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paidAt!: string;
}

export class VehiclePayableBillDto {
  @ApiProperty() invoice_number!: string;
  @ApiProperty({ type: String, format: 'date' }) invoice_date!: string;
  @ApiProperty({ description: 'Decimal string' }) gross!: string;
  @ApiProperty({
    description: 'Decimal string: bill minus the received price',
  })
  difference!: string;
  @ApiProperty({ enum: VehiclePurchaseBillDecision }) decision!: string;
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Day the difference was booked; later than the bill in a locked month',
  })
  booking_date!: string | null;
  @ApiProperty({ description: 'Sold under the margin scheme before the bill' })
  tax_check_required!: boolean;
}

export class VehiclePayableDetailDto extends VehiclePayableRowDto {
  @ApiProperty({ type: [VehiclePayablePaymentDto] })
  payments!: VehiclePayablePaymentDto[];

  @ApiProperty({ type: [VehiclePayableOffsetInvoiceDto] })
  offset_invoices!: VehiclePayableOffsetInvoiceDto[];

  @ApiProperty({ enum: VehiclePurchasePaymentMethod, isArray: true })
  methods!: string[];

  @ApiProperty({ type: VehiclePayableContractDto, nullable: true })
  contract!: VehiclePayableContractDto | null;

  @ApiProperty({ type: VehiclePayableBillDto, nullable: true })
  bill!: VehiclePayableBillDto | null;

  @ApiProperty({
    description: 'The car takes a supplier bill and has none yet',
  })
  can_enter_bill!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'VAT contained in the received price while a bill can be entered (decimal string)',
  })
  included_vat!: string | null;

  @ApiProperty({
    type: VehiclePayableLoanDto,
    nullable: true,
    description: 'Open financing on the car (AUT-4601)',
  })
  open_loan!: VehiclePayableLoanDto | null;
}
