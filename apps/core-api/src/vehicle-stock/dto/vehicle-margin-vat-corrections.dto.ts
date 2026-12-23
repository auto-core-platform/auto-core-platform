import { ApiProperty } from '@nestjs/swagger';

export class VehicleMarginVatCorrectionRowDto {
  @ApiProperty()
  sale_id!: string;

  @ApiProperty({ type: String, nullable: true })
  invoice_number!: string | null;

  @ApiProperty({ format: 'date-time' })
  invoice_date!: string;

  @ApiProperty({ description: 'Gross sale price.' })
  sale_price!: string;

  @ApiProperty({ type: String, nullable: true })
  purchase_price!: string | null;

  @ApiProperty({ description: 'Margin VAT stored on the invoice.' })
  tax_old!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Margin VAT on sale minus purchase price; null without a purchase price.',
  })
  tax_new!: string | null;

  @ApiProperty({ type: String, nullable: true })
  difference!: string | null;

  @ApiProperty({ description: 'Part of an accounting export run.' })
  exported!: boolean;
}

export class VehicleMarginVatCorrectionsResponseDto {
  @ApiProperty({ type: [VehicleMarginVatCorrectionRowDto] })
  data!: VehicleMarginVatCorrectionRowDto[];
}
