import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsUUID, Max, Min } from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../../inventory/stock-quantity-limit.js';

export class ReportPickNotFoundDto {
  @ApiProperty({ format: 'uuid', description: 'Bin the picker looked into.' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({
    minimum: 0,
    maximum: MAX_STOCK_QUANTITY_PER_BOOKING,
    description: 'How many are really there.',
  })
  @IsNumber()
  @Min(0)
  @Max(MAX_STOCK_QUANTITY_PER_BOOKING)
  countedQuantity!: number;
}

export class PickNotFoundBinDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  parentName!: string | null;

  @ApiProperty({ type: String, example: '2' })
  available!: string;
}

export class PickNotFoundResponseDto {
  @ApiProperty({ format: 'uuid' })
  catalogItemId!: string;

  @ApiProperty({ format: 'uuid' })
  locationId!: string;

  @ApiProperty({
    type: String,
    example: '3',
    description: 'On-hand quantity of the bin at the time of the report.',
  })
  expectedQuantity!: string;

  @ApiProperty({
    example: 'INV-2026-0007',
    description: 'Stock count that holds the bin for a recount.',
  })
  countNumber!: string;

  @ApiProperty({
    type: [PickNotFoundBinDto],
    description: 'Other bins of the site with free stock of the article.',
  })
  otherBins!: PickNotFoundBinDto[];
}
