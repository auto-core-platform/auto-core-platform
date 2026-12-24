import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { VehiclePurchaseTaxBasis } from '@prisma/client';

export class ConfirmVehiclePurchaseTaxDto {
  @ApiProperty({ enum: VehiclePurchaseTaxBasis })
  @IsEnum(VehiclePurchaseTaxBasis)
  tax_basis!: VehiclePurchaseTaxBasis;

  @ApiPropertyOptional({ type: String, maxLength: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  seller_invoice_number?: string;
}
