import { CustomerPaymentMode } from '@prisma/client';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsDateString,
  Min,
  Max,
  MaxLength,
  ValidateIf,
  IsNumber,
  IsEnum,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt32 } from '../../common/decorators/is-int32.decorator.js';
import { MAX_NEXT_INVOICE_NUMBER } from '../finance-invoice-prefix.helpers.js';

type FinanceSettingsContext = {
  lock_date?: string | null;
};

export class UpdateFinanceSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  fiscal_year_start_month?: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((o: FinanceSettingsContext) => o.lock_date !== null)
  @IsDateString()
  lock_date?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_NEXT_INVOICE_NUMBER)
  next_invoice_number?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  invoice_prefix?: string;

  @ApiPropertyOptional({
    description: 'AUT-2948: credit note number prefix of the legal entity.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  credit_note_prefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  bank_reconciliation_enabled?: boolean;

  @ApiPropertyOptional({
    description:
      'Split invoicing (AUT-640): one invoice per cost bearer and payer. OWNER only.',
  })
  @IsOptional()
  @IsBoolean()
  split_invoicing_enabled?: boolean;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: 10,
    description:
      'AUT-3871: surplus over the approved estimate, gross percent, from which the customer has to be told or asked.',
  })
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.estimate_overrun_threshold_pct !== undefined,
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10)
  estimate_overrun_threshold_pct?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: 365,
    description:
      'AUT-2925: days after which customer credit without a purpose is due.',
  })
  @ValidateIf(
    (o: Record<string, unknown>) => o.customer_advance_due_days !== undefined,
  )
  @IsInt()
  @Min(1)
  @Max(365)
  customer_advance_due_days?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: 100,
    description:
      'AUT-2915: highest rest (EUR) a bank allocation may write off as Kleinbetrag.',
  })
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.write_off_small_amount_limit !== undefined,
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  write_off_small_amount_limit?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: 10,
    description:
      'AUT-2915: highest rest a bank allocation may write off as Skonto, percent of the invoice gross.',
  })
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.write_off_skonto_percent_limit !== undefined,
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10)
  write_off_skonto_percent_limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  dunning_enabled?: boolean;

  @ApiPropertyOptional({
    description:
      'Four-eyes rule (AUT-2122): the user who completed a stocktake may not post it.',
  })
  @IsOptional()
  @IsBoolean()
  inventory_count_four_eyes?: boolean;

  @ApiPropertyOptional({
    enum: CustomerPaymentMode,
    enumName: 'CustomerPaymentMode',
    description: 'AUT-4520: payment mode of new customers.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CustomerPaymentMode)
  default_customer_payment_mode?: CustomerPaymentMode;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-2595) for labor lines; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) => o.default_revenue_group_labor_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_labor_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-2595) for ancillary service lines; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) => o.default_revenue_group_fee_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_fee_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-2595) for vehicle margin sales; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.default_revenue_group_vehicle_margin_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_vehicle_margin_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-4545) for the car on a standard-VAT vehicle sale; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.default_revenue_group_vehicle_standard_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_vehicle_standard_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-4545) for accessories on a vehicle sale; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.default_revenue_group_accessory_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_accessory_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-4545) for the transfer on a vehicle sale; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) =>
      o.default_revenue_group_transfer_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_transfer_id?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Default revenue group (AUT-2595) for manual lines without a catalog group; null clears it.',
  })
  @IsOptional()
  @ValidateIf(
    (o: Record<string, unknown>) => o.default_revenue_group_manual_id !== null,
  )
  @IsInt32(1)
  default_revenue_group_manual_id?: number | null;
}
