import { ApiProperty } from '@nestjs/swagger';

export class WorkshopShopSuppliesPreviewDto {
  @ApiProperty({ type: String, example: '3' })
  percent!: string;

  @ApiProperty({ type: String, example: '6.00' })
  net!: string;

  @ApiProperty({ type: String, example: '20.00' })
  tax_rate!: string;
}

export class WorkshopBillingPreviewDto {
  @ApiProperty({
    type: WorkshopShopSuppliesPreviewDto,
    nullable: true,
    description:
      'Shop supplies line the invoice of this order would carry (cap applied); null when there is none.',
  })
  shop_supplies!: WorkshopShopSuppliesPreviewDto | null;
}
