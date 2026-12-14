import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class FinanceSettingsQueryDto {
  @ApiPropertyOptional({
    description:
      'Legal entity whose invoice number series and lock date to read or change (default: the one of the active site).',
  })
  @IsOptional()
  @IsUUID()
  legal_entity_id?: string;
}
