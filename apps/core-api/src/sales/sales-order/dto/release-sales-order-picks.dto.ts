import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class ReleaseSalesOrderPicksDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Line to reset; without it every line of the order is reset.',
  })
  @IsUUID()
  @IsOptional()
  item_id?: string;
}
