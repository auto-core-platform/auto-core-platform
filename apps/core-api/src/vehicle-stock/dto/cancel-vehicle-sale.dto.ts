import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const VEHICLE_SALE_CANCEL_REASON_MAX = 500;

export class CancelVehicleSaleDto {
  @ApiProperty({
    description: 'Why the sale draft is cancelled (mandatory).',
    maxLength: VEHICLE_SALE_CANCEL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(VEHICLE_SALE_CANCEL_REASON_MAX)
  reason!: string;
}
