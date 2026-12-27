import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class GermanExportPeriodDto {
  @ApiProperty({ example: '2027-01-01' })
  @Matches(DAY)
  @IsISO8601({ strict: true })
  from!: string;

  @ApiProperty({ example: '2027-01-31' })
  @Matches(DAY)
  @IsISO8601({ strict: true })
  to!: string;
}

export class GermanExportListQueryDto {
  @ApiPropertyOptional({ description: 'Last file of the page before.' })
  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}

export class GermanClosingTransferDto {
  @ApiProperty()
  closingId!: string;

  @ApiProperty()
  registerName!: string;

  @ApiProperty()
  number!: number;

  @ApiProperty({ example: '2027-01-31' })
  businessDay!: string;

  @ApiProperty({ enum: ['PENDING', 'SENT', 'ERROR'] })
  state!: 'PENDING' | 'SENT' | 'ERROR';

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ERROR: the reason of the provider. Else NOT_CONFIGURED or UNAVAILABLE after a failed attempt.',
  })
  error!: string | null;
}

export class GermanArchiveDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['TSE', 'DSFINVK'] })
  kind!: 'TSE' | 'DSFINVK';

  @ApiProperty({
    type: String,
    nullable: true,
    description: '"YYYY-MM" monthly, "FINAL" before the TSS ended, else null.',
  })
  month!: string | null;

  @ApiProperty({ type: String, nullable: true })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true })
  to!: string | null;

  @ApiProperty({ enum: ['REQUESTED', 'READY', 'FAILED'] })
  state!: 'REQUESTED' | 'READY' | 'FAILED';

  @ApiProperty({
    type: String,
    nullable: true,
    enum: [
      'NOT_CONFIGURED',
      'UNAVAILABLE',
      'REJECTED',
      'EXPORT_FAILED',
      'CLOSINGS_NOT_TRANSFERRED',
    ],
  })
  failure!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'SHA-256' })
  checksum!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class GermanExportOverviewDto {
  @ApiProperty({
    type: [GermanClosingTransferDto],
    description: 'Closings of the site that are not COMPLETED yet.',
  })
  closings!: GermanClosingTransferDto[];

  @ApiProperty({ type: [GermanArchiveDto], description: 'Newest first.' })
  files!: GermanArchiveDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;

  @ApiProperty({
    type: [GermanArchiveDto],
    description: 'Every automatic archive that failed, however old.',
  })
  failedFiles!: GermanArchiveDto[];
}
