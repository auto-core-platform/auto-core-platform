import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
const MAX_INVOICES = 30;

export class OpenRegisterPaymentDto {
  @ApiProperty()
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty({ type: [String], description: 'In the order shown.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_INVOICES)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  invoiceIds!: string[];
}

export class RegisterPaymentLineDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  invoiceId!: string;

  @ApiProperty({ example: '119.00' })
  @Matches(MONEY)
  amount!: string;
}

export class LateEntryDto {
  @ApiProperty({ description: 'Time written on the paper receipt.' })
  @IsISO8601()
  paperTime!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  paperNumber!: string;

  @ApiProperty()
  @IsISO8601()
  outageStart!: string;

  @ApiProperty()
  @IsISO8601()
  outageEnd!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}

export class PayRegisterPaymentDto {
  @ApiProperty({ type: [RegisterPaymentLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_INVOICES)
  @ValidateNested({ each: true })
  @Type(() => RegisterPaymentLineDto)
  lines!: RegisterPaymentLineDto[];

  @ApiProperty({ example: '119.00' })
  @Matches(MONEY)
  cashAmount!: string;

  @ApiProperty({ example: '0.00' })
  @Matches(MONEY)
  cardAmount!: string;

  @ApiPropertyOptional({ description: 'Cash handed over; change is computed.' })
  @IsOptional()
  @Matches(MONEY)
  cashGiven?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  amlConfirmed?: boolean;

  @ApiPropertyOptional({ type: LateEntryDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LateEntryDto)
  lateEntry?: LateEntryDto;
}

export class ZeroReceiptDto {
  @ApiProperty()
  @IsUUID()
  idempotencyKey!: string;
}

export class CorrectRegisterPaymentDto {
  @ApiProperty()
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}

export class PrintRegisterReceiptDto {
  @ApiProperty({ enum: ['THERMAL', 'A4'] })
  @IsIn(['THERMAL', 'A4'])
  format!: 'THERMAL' | 'A4';
}

export class OfferRegisterReceiptDto {
  @ApiProperty({ enum: ['NOT_TAKEN', 'SCREEN', 'EMAIL', 'PRINTER_BROKEN'] })
  @IsIn(['NOT_TAKEN', 'SCREEN', 'EMAIL', 'PRINTER_BROKEN'])
  kind!: 'NOT_TAKEN' | 'SCREEN' | 'EMAIL' | 'PRINTER_BROKEN';

  @ApiPropertyOptional({
    description: 'Customer agrees to an electronic receipt.',
  })
  @IsOptional()
  @IsBoolean()
  consent?: boolean;

  @ApiPropertyOptional({ description: 'Why the printer does not work.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class RegisterPaymentRegisterDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() testEnvironment!: boolean;
  @ApiProperty({ description: 'The last signature failed.' })
  tseDown!: boolean;
  @ApiProperty({ enum: ['AT', 'DE'] }) country!: 'AT' | 'DE';
}

export class RegisterPaymentInvoiceDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty() date!: string;
  @ApiProperty() outstanding!: string;
  @ApiProperty({ description: 'Cash already taken for this invoice.' })
  cashPaid!: string;
}

export class RegisterPaymentOptionsDto {
  @ApiProperty({ type: [RegisterPaymentRegisterDto] })
  registers!: RegisterPaymentRegisterDto[];

  @ApiProperty() customerName!: string;
  @ApiProperty({ type: String, nullable: true })
  customerEmail!: string | null;

  @ApiProperty({ type: [RegisterPaymentInvoiceDto] })
  invoices!: RegisterPaymentInvoiceDto[];
}

export class RegisterPaymentOpenedDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty() tseAvailable!: boolean;
}

export class RegisterPaymentShareDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty() invoiceNumber!: string;
  @ApiProperty() amount!: string;
}

export class RegisterPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty() registerName!: string;
  @ApiProperty({
    enum: [
      'PENDING',
      'SIGNED',
      'UNSIGNED_TSE_FAILURE',
      'UNSIGNED_REPLAY_PENDING',
      'CANCELLED',
      'DRAFT',
    ],
  })
  state!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [RegisterPaymentShareDto] })
  invoices!: RegisterPaymentShareDto[];
  @ApiProperty() total!: string;
  @ApiProperty() cash!: string;
  @ApiProperty() card!: string;
  @ApiProperty({ type: String, nullable: true })
  change!: string | null;
  @ApiProperty({ type: String, nullable: true })
  qrCodeData!: string | null;
  @ApiProperty() testEnvironment!: boolean;
  @ApiProperty({ enum: ['AT', 'DE'] }) country!: 'AT' | 'DE';
  @ApiProperty({
    description: 'The receipt says that the security unit failed.',
  })
  signatureFailed!: boolean;
  @ApiProperty({ description: 'Austria: 0.00 receipt without a payment.' })
  zeroReceipt!: boolean;
  @ApiProperty({ description: 'Set on a correction entry.' })
  isCorrection!: boolean;
  @ApiProperty({ description: 'A correction of this entry exists.' })
  corrected!: boolean;
  @ApiProperty({ description: 'A print or an electronic offer is recorded.' })
  receiptOffered!: boolean;
  @ApiProperty() printed!: boolean;
}

export class RegisterPaymentListDto {
  @ApiProperty({ type: [RegisterPaymentDto] })
  data!: RegisterPaymentDto[];
  /** What the invoice page needs from someone who may not read the settlement. */
  @ApiProperty() usesRegister!: boolean;
  @ApiProperty() outstanding!: string;
  @ApiProperty() siteTimezone!: string;
  @ApiProperty({ type: String, nullable: true }) customerEmail!: string | null;
}
