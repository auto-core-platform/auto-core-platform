import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class RestoreOpenItemSnapshotDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Run id of the previous snapshot shown in the confirmation',
  })
  @IsUUID()
  previousRunId!: string;
}

export class OpenItemSnapshotSummaryDto {
  @ApiProperty() run_id!: string;
  @ApiProperty() as_of!: string;
  @ApiProperty() count!: number;
  @ApiProperty() remaining_amount!: string;
}

export class OpenItemRestoreResponseDto {
  @ApiProperty() legal_entity_name!: string;
  @ApiProperty({
    type: OpenItemSnapshotSummaryDto,
    description: 'Snapshot that was current before the restore',
  })
  current!: OpenItemSnapshotSummaryDto;
  @ApiProperty({ type: OpenItemSnapshotSummaryDto, nullable: true })
  previous!: OpenItemSnapshotSummaryDto | null;
}
