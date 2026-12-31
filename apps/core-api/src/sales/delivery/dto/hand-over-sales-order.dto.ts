import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CustomerBlockOverrideDto } from '../../../common/dto/customer-block-override.dto.js';

export class HandOverSalesOrderDto extends CustomerBlockOverrideDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Who fetched the goods. Printed on the delivery note.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  picked_up_by?: string;

  @ApiPropertyOptional({
    description:
      'Hands over only what is in stock; the rest moves to a follow-up order.',
  })
  @IsOptional()
  @IsBoolean()
  only_in_stock?: boolean;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'updatedAt of the order as the client loaded it. A handover based on an older version is rejected with 409 SALES_ORDER_STALE.',
  })
  @IsISO8601()
  @IsOptional()
  expectedUpdatedAt?: string;
}
