import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class CustomerStatementQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  legalEntityId?: string;
}

export class CustomerStatementEntryDto {
  @ApiProperty({ format: 'uuid' }) legalEntityId!: string;
  @ApiProperty() legalEntityName!: string;
  @ApiProperty({ example: 'Kontoauszug-2026-12-30-Muster-GmbH.pdf' })
  filename!: string;
}

export class CustomerStatementListDto {
  @ApiProperty({ type: [CustomerStatementEntryDto] })
  statements!: CustomerStatementEntryDto[];
}
