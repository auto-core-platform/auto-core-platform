import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PurchaseInvoiceHoldDto } from '../purchase/dto/purchase-invoice-hold.dto.js';

export const MAX_COLLECTIVE_BILLS = 200;
const MAX_COLLECTIVE_CREDITS = 50;
const AMOUNT = /^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/;

export const BANK_COLLECTIVE_PRESELECTIONS = [
  'REFERENCE',
  'DUE_DAY',
  'NONE',
] as const;

export class BankCollectiveOptionsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vendorId?: string;
}

class BankCollectiveVendorDto {
  @ApiProperty({ format: 'uuid' })
  vendorId!: string;

  @ApiProperty()
  name!: string;
}

export class BankCollectiveBillDto {
  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty({ example: '2026-11-10' })
  dueDate!: string;

  @ApiProperty()
  openAmount!: string;

  @ApiProperty({ description: 'Cash discount available on the booking day.' })
  discount!: string;

  @ApiProperty()
  preselected!: boolean;

  @ApiProperty({
    type: () => PurchaseInvoiceHoldDto,
    nullable: true,
    description: 'Active "do not pay" mark (AUT-4911).',
  })
  hold!: PurchaseInvoiceHoldDto | null;
}

export class BankCollectiveCreditDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty()
  remainingAmount!: string;

  @ApiProperty()
  preselected!: boolean;
}

export class BankCollectiveOptionsDto {
  @ApiProperty({ type: [BankCollectiveVendorDto] })
  vendors!: BankCollectiveVendorDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  vendorId!: string | null;

  @ApiProperty({ enum: BANK_COLLECTIVE_PRESELECTIONS })
  preselection!: (typeof BANK_COLLECTIVE_PRESELECTIONS)[number];

  @ApiProperty({
    description: 'Whether the caller may deviate from the discount terms.',
  })
  canOverrideSkonto!: boolean;

  @ApiProperty({ type: [BankCollectiveBillDto] })
  bills!: BankCollectiveBillDto[];

  @ApiProperty({ type: [BankCollectiveCreditDto] })
  credits!: BankCollectiveCreditDto[];
}

class ConfirmCollectiveBillDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({
    description: 'Open amount the user saw; a change refuses the whole debit.',
  })
  @IsString()
  @Matches(AMOUNT)
  openAmount!: string;

  @ApiPropertyOptional({ description: 'Cash discount taken on this bill.' })
  @IsOptional()
  @IsString()
  @Matches(AMOUNT)
  discount?: string;

  @ApiPropertyOptional({
    description: 'Pay only this part of the bill (one bill per debit).',
  })
  @IsOptional()
  @IsString()
  @Matches(AMOUNT)
  amount?: string;
}

class ConfirmCollectiveCreditDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  creditNoteId!: string;

  @ApiProperty({ description: 'Remaining credit the user saw; it is used up.' })
  @IsString()
  @Matches(AMOUNT)
  remainingAmount!: string;
}

export class ConfirmBankCollectiveDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483646)
  expectedVersion!: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ type: [ConfirmCollectiveBillDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_COLLECTIVE_BILLS)
  @ArrayUnique((bill: ConfirmCollectiveBillDto) => bill.invoiceId)
  @ValidateNested({ each: true })
  @Type(() => ConfirmCollectiveBillDto)
  bills!: ConfirmCollectiveBillDto[];

  @ApiPropertyOptional({ type: [ConfirmCollectiveCreditDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_COLLECTIVE_CREDITS)
  @ArrayUnique((credit: ConfirmCollectiveCreditDto) => credit.creditNoteId)
  @ValidateNested({ each: true })
  @Type(() => ConfirmCollectiveCreditDto)
  credits?: ConfirmCollectiveCreditDto[];

  @ApiPropertyOptional({
    description: 'Required to write off a rest up to 0.05.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  restReason?: string;

  @ApiPropertyOptional({
    description: 'Required when a discount deviates from the terms of a bill.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  skontoNote?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-4911: why a bill marked "do not pay" is booked as paid; required for one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holdNote?: string;
}
