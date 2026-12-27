import { ApiProperty } from '@nestjs/swagger';

export class InventoryLastPurchaseDto {
  @ApiProperty({ example: '30.0000' })
  unit_cost!: string;

  @ApiProperty({ format: 'date-time' })
  booked_at!: string;
}

export class InventoryCostSummaryDto {
  @ApiProperty({ type: String, nullable: true, example: '25.0000' })
  average_unit_cost!: string | null;

  @ApiProperty({ description: 'Valued quantity of the legal entity' })
  valued_quantity!: string;

  @ApiProperty({ type: String, nullable: true, example: '250.00' })
  stock_value!: string | null;

  @ApiProperty({ type: InventoryLastPurchaseDto, nullable: true })
  last_purchase!: InventoryLastPurchaseDto | null;
}
