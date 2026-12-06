import { ApiProperty } from '@nestjs/swagger';

export class ScannerDuplicateWriteEntryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  operation!: string;
  @ApiProperty({ type: String })
  userEmail!: string;
  @ApiProperty({ format: 'uuid' })
  catalogItemId!: string;
  @ApiProperty()
  articleNumber!: string;
  @ApiProperty()
  articleName!: string;
  /** Decimal string, three places. */
  @ApiProperty()
  quantity!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  committedAt!: Date;
  /** When the write it repeats was committed. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  earlierCommittedAt!: Date | null;
  /** The ledger posting group of this write. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  movementGroupId!: string | null;
}

export class ScannerDuplicateWritePageResponseDto {
  @ApiProperty({ type: [ScannerDuplicateWriteEntryResponseDto] })
  data!: ScannerDuplicateWriteEntryResponseDto[];
  @ApiProperty()
  total!: number;
  @ApiProperty()
  page!: number;
  @ApiProperty()
  pageSize!: number;
}
