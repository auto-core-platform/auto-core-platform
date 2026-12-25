import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ImportUndoCountsDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  toDelete!: number;

  @ApiProperty()
  toRestore!: number;

  @ApiProperty()
  conflicts!: number;

  @ApiProperty()
  blocked!: number;
}

export class ImportUndoPriceChangeDto {
  @ApiProperty({ type: Number, nullable: true })
  currentCost!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  currentRetail!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  previousCost!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  previousRetail!: number | null;

  @ApiPropertyOptional({
    description:
      "The list changed only the supplier's article; the part's prices stay.",
  })
  offerOnly?: boolean;
}

export class ImportUndoRowPreviewDto {
  @ApiProperty()
  rowNumber!: number;

  @ApiProperty()
  entityType!: string;

  @ApiPropertyOptional({ nullable: true })
  entityId?: string | null;

  @ApiProperty({ enum: ['CREATE', 'UPDATE'] })
  action!: 'CREATE' | 'UPDATE';

  @ApiProperty({ enum: ['ELIGIBLE', 'CONFLICT', 'BLOCKED'] })
  status!: 'ELIGIBLE' | 'CONFLICT' | 'BLOCKED';

  @ApiPropertyOptional()
  reason?: string;

  @ApiPropertyOptional({ type: [String] })
  references?: string[];

  @ApiPropertyOptional()
  displayName?: string;

  @ApiPropertyOptional({
    type: ImportUndoPriceChangeDto,
    description: 'Supplier price lists only: prices now and after the undo',
  })
  priceChange?: ImportUndoPriceChangeDto;
}

export class ImportUndoPreviewResponseDto {
  @ApiProperty()
  jobId!: string;

  @ApiProperty({ enum: ['ELIGIBLE', 'CONFLICT', 'BLOCKED'] })
  status!: 'ELIGIBLE' | 'CONFLICT' | 'BLOCKED';

  @ApiProperty()
  canUndo!: boolean;

  @ApiProperty({ type: ImportUndoCountsDto })
  counts!: ImportUndoCountsDto;

  @ApiProperty({ type: [ImportUndoRowPreviewDto] })
  deletions!: ImportUndoRowPreviewDto[];

  @ApiProperty({ type: [ImportUndoRowPreviewDto] })
  restorations!: ImportUndoRowPreviewDto[];

  @ApiProperty({ type: [ImportUndoRowPreviewDto] })
  conflicts!: ImportUndoRowPreviewDto[];

  @ApiProperty({ type: [ImportUndoRowPreviewDto] })
  blocked!: ImportUndoRowPreviewDto[];
}
