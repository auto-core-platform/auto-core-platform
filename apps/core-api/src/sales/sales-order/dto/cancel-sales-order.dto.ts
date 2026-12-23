import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const SALES_ORDER_CANCEL_REASON_MAX = 500;

export class CancelSalesOrderDto {
  @ApiProperty({
    description: 'Why the order is cancelled (mandatory).',
    maxLength: SALES_ORDER_CANCEL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(SALES_ORDER_CANCEL_REASON_MAX)
  reason!: string;
}
