import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNumber, IsOptional, Max } from 'class-validator';

export class ApplyImportJobDto {
  @ApiPropertyOptional({
    description: 'Accept all price changes exceeding the threshold',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  accept_all_price_jumps?: boolean;

  @ApiPropertyOptional({
    description: 'Specific row numbers where price jumps are accepted',
    type: [Number],
    example: [1, 2, 5],
  })
  @IsOptional()
  @IsArray()
  @IsNumber({}, { each: true })
  accepted_row_numbers?: number[];

  @ApiPropertyOptional({
    description:
      'Accept all rows priced below cost or without markup (price list and part imports)',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  accept_all_price_losses?: boolean;

  @ApiPropertyOptional({
    description: 'Specific row numbers where a loss price is accepted',
    type: [Number],
    example: [3, 4],
  })
  @IsOptional()
  @IsArray()
  @IsNumber({}, { each: true })
  @Max(1_000_000, { each: true })
  accepted_loss_row_numbers?: number[];

  @ApiPropertyOptional({
    description:
      'Confirm that an open items file older than the current snapshot replaces it',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  accept_older_snapshot?: boolean;
}
