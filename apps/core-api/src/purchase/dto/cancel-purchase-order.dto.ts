import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const PURCHASE_ORDER_CANCEL_REASON_MAX = 500;

export class CancelPurchaseOrderDto {
  @ApiProperty({
    description:
      'Why the order is cancelled (mandatory). Shown in the order history with the user.',
    maxLength: PURCHASE_ORDER_CANCEL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(PURCHASE_ORDER_CANCEL_REASON_MAX)
  reason!: string;

  @ApiPropertyOptional({
    description:
      'Opens a complaint for goods a posted bill waits for and that are now cancelled.',
  })
  @IsOptional()
  @IsBoolean()
  complaintForBilledGoods?: boolean;
}
