import { ApiProperty } from '@nestjs/swagger';

export class CatalogItemLifecycleDto {
  @ApiProperty()
  inactive!: boolean;

  @ApiProperty({ description: 'Stock on hand across all sites' })
  stock!: number;

  @ApiProperty({
    description:
      'Quantity still held by open workshop reservations and sales picks',
  })
  reserved!: number;

  @ApiProperty({ description: 'Purchase orders not fully received' })
  openOrders!: number;

  @ApiProperty()
  openOrderQuantity!: number;
}
