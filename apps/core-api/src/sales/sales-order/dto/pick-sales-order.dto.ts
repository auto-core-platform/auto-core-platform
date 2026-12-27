import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class PickSalesOrderDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Line to pick; without it every article line is picked.',
  })
  @IsUUID()
  @IsOptional()
  item_id?: string;
}
