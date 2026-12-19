import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PartsShortageResponseDto {
  @ApiProperty({ format: 'uuid' })
  workshopOrderId!: string;

  @ApiProperty()
  workshopOrderNumber!: string;

  @ApiProperty({ format: 'uuid' })
  workshopTaskId!: string;

  @ApiProperty({ format: 'uuid' })
  workshopTaskLineItemId!: string;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, example: '4.000' })
  lineQuantity!: string;

  @ApiProperty({ type: String, example: '1.500' })
  consumedQuantity!: string;

  @ApiProperty({ type: String, example: '1.000' })
  activeCommitment!: string;

  @ApiProperty({ type: String, example: '1.500' })
  shortageQuantity!: string;

  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty({
    description: 'Vehicle make label from the workshop order vehicle.',
  })
  vehicleMake!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Vehicle-make Brand id used to group the requisition sheet.',
  })
  vehicleMakeBrandId!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Licence plate of the workshop order vehicle.',
  })
  plate!: string | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'Scheduled start of the workshop order.',
  })
  scheduledStartAt!: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description:
      'Catalog item of the line; a line without one cannot be ordered.',
  })
  catalogItemId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12.50',
    description: 'Catalog cost price, offered as a default unit cost.',
  })
  suggestedUnitCost!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Brand of the catalog article (AUT-2757); the vendor must carry it, not the vehicle make.',
  })
  catalogItemBrandId!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the article brand, for messages.',
  })
  catalogItemBrandName!: string | null;
}
