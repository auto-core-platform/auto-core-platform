import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateBankExportDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legal_entity_id!: string;
}

export class BankExportBatchDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  legal_entity_id!: string;

  @ApiProperty({ description: 'Running number per legal entity.' })
  sequence!: number;

  @ApiProperty()
  file_name!: string;

  @ApiProperty()
  allocation_count!: number;

  @ApiProperty()
  reversal_count!: number;

  @ApiProperty({ type: String, nullable: true })
  created_by!: string | null;

  @ApiProperty()
  createdAt!: string;
}

class BankExportPageMetaDto {
  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class ListBankExportBatchesResponseDto {
  @ApiProperty({ type: [BankExportBatchDto] })
  data!: BankExportBatchDto[];

  @ApiProperty({ type: BankExportPageMetaDto })
  meta!: BankExportPageMetaDto;
}

export class HandleBankFollowUpDto {
  @ApiProperty({ maxLength: 240, description: 'Required accounting note.' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(240)
  note!: string;
}

export class BankFollowUpHandledDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  accounting_handled_at!: string;
}

export class ListBankExportsQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legal_entity_id!: string;

  @ApiPropertyOptional({ description: 'Sequence of the last batch seen.' })
  @IsOptional()
  @Matches(/^\d{1,9}$/)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === '' ? undefined : Number(value),
  )
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
