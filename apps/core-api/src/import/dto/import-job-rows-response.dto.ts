import { ApiProperty } from '@nestjs/swagger';
import { ImportRowAction } from '@prisma/client';

export class ImportRowChangeDto {
  @ApiProperty()
  field!: string;

  @ApiProperty({
    nullable: true,
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
  })
  old!: string | number | boolean | null;

  @ApiProperty({
    nullable: true,
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
  })
  new!: string | number | boolean | null;
}

export class ImportJobRowDto {
  @ApiProperty()
  row_no!: number;

  @ApiProperty({ nullable: true })
  external_id!: string | null;

  @ApiProperty({ enum: ImportRowAction, enumName: 'ImportRowAction' })
  action!: ImportRowAction;

  @ApiProperty({ nullable: true })
  entity_id!: string | null;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  errors!: unknown[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  warnings!: unknown[];

  @ApiProperty({ nullable: true, type: Object })
  normalized!: Record<string, unknown> | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Readable name of the record of this row',
  })
  record_label!: string | null;

  @ApiProperty({
    type: [ImportRowChangeDto],
    description: 'Fields an update row changes, only before the job is applied',
  })
  changes!: ImportRowChangeDto[];
}

export class ImportJobRowsResponseDto {
  @ApiProperty({ type: [ImportJobRowDto] })
  data!: ImportJobRowDto[];

  @ApiProperty()
  meta!: { total: number; page: number; limit: number };
}
