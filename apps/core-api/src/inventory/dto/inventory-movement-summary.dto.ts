import { ApiProperty } from '@nestjs/swagger';

export class InventoryMovementDateDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-20',
    description: 'Day (YYYY-MM-DD) of the movement booked in ACP',
  })
  acp!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2021-03-14',
    description: 'Day (YYYY-MM-DD) taken over from before ACP',
  })
  before_acp!: string | null;
}

export class InventoryMovementMonthDto {
  @ApiProperty({ example: '2026-11', description: 'Month (YYYY-MM)' })
  month!: string;

  @ApiProperty({
    example: '4.000',
    description: 'Quantity sold or used in ACP, net of returns before billing',
  })
  acp!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12.000',
    description:
      'Quantity taken over from before ACP, net of returns; may be negative',
  })
  before_acp!: string | null;
}

export class InventoryMovementSummaryDto {
  @ApiProperty({ type: InventoryMovementDateDto })
  last_issue!: InventoryMovementDateDto;

  @ApiProperty({ type: InventoryMovementDateDto })
  last_receipt!: InventoryMovementDateDto;

  @ApiProperty({ type: InventoryMovementDateDto })
  first_receipt!: InventoryMovementDateDto;

  @ApiProperty({
    type: [InventoryMovementMonthDto],
    description: 'Newest first; only months with a value on either side',
  })
  months!: InventoryMovementMonthDto[];
}
