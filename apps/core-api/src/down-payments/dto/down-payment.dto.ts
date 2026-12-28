import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class DownPaymentSourceDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  salesOrderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicleSaleId?: string;
}

export class CreateDownPaymentDto extends DownPaymentSourceDto {
  @ApiPropertyOptional({
    description:
      'Gross amount. Without amount and percent the held reservation deposit of a vehicle sale is taken over.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99_999_999.99)
  amount?: number;

  @ApiPropertyOptional({ description: 'Share of the order total in percent.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  percent?: number;
}

export class DownPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty() invoiceId!: string;
  @ApiProperty() number!: string;
  @ApiProperty({ format: 'date' }) date!: string;
  @ApiProperty() net!: string;
  @ApiProperty() tax!: string;
  @ApiProperty() gross!: string;
  @ApiProperty({
    example: '5000.00',
    description:
      'Money on this down payment invoice, settled or still pending.',
  })
  received!: string;
  @ApiProperty({
    example: '5000.00',
    description:
      'Settled money only, as in the open amount of the invoice; pending payments are left out.',
  })
  paid!: string;
  @ApiProperty({ enum: ['OPEN', 'PAID', 'CANCELLED', 'DEDUCTED'] })
  status!: 'OPEN' | 'PAID' | 'CANCELLED' | 'DEDUCTED';
  @ApiProperty({ type: String, nullable: true })
  deductedOnNumber!: string | null;
}

export class DownPaymentListDto {
  @ApiProperty({ type: [DownPaymentDto] })
  items!: DownPaymentDto[];
}
