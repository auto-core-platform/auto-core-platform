import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches, MaxLength } from 'class-validator';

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

export class ListBankExportBatchesResponseDto {
  @ApiProperty({ type: [BankExportBatchDto] })
  data!: BankExportBatchDto[];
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
}
