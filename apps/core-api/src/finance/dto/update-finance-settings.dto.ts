import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsDateString,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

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
  next_invoice_number?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  invoice_prefix?: string;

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
}
