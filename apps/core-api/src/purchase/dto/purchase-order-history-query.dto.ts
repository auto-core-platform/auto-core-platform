import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class PurchaseOrderHistoryQueryDto {
  @ApiPropertyOptional({
    description:
      'nextCursor of the previous page. The history is read newest first.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;
}
