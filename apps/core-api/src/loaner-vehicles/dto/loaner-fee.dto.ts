import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CostBearer } from '@prisma/client';
import { LoanerBookingResponseDto } from './loaner-booking.dto.js';

export class WaiveLoanerFeeDto {
  @ApiProperty({ maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class OpenLoanerFeeDto {
  @ApiProperty({ type: () => LoanerBookingResponseDto })
  booking!: LoanerBookingResponseDto;

  @ApiPropertyOptional({
    description: 'Amount incl. VAT; omitted without customer.read.',
  })
  amountCents?: number;

  @ApiProperty({
    enum: CostBearer,
    description:
      'Bearer of the open days; CUSTOMER once only charges are open.',
  })
  costBearer!: CostBearer;

  @ApiProperty({
    description:
      'Something can be invoiced to the customer: open charges, or open days the customer bears.',
  })
  customerBillable!: boolean;

  @ApiPropertyOptional({
    description:
      'Days not borne by the customer, part of amountCents; omitted without customer.read.',
  })
  houseAmountCents?: number;
}

export class OpenLoanerFeeListDto {
  @ApiProperty({ type: [OpenLoanerFeeDto] })
  data!: OpenLoanerFeeDto[];
}

export class LoanerFeeInvoiceDto {
  @ApiProperty({ description: 'The invoice draft of this loaner cost.' })
  invoiceId!: string;
}

export class LoanerFeeWaivedDto {
  @ApiProperty()
  id!: string;
}
