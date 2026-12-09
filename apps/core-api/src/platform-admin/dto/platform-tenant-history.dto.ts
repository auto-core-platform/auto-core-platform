import { ApiProperty } from '@nestjs/swagger';

export class PlatformTenantHistoryChangeDto {
  @ApiProperty({
    description: 'Changed tenant field (name, slug, isActive, ...)',
  })
  field!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'JSON-encoded value before the change',
  })
  before!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'JSON-encoded value after the change',
  })
  after!: string | null;
}

export class PlatformTenantHistoryEntryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['CREATE', 'UPDATE', 'DELETE'] })
  action!: 'CREATE' | 'UPDATE' | 'DELETE';

  @ApiProperty({ type: String, nullable: true })
  actorUserId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actorEmail!: string | null;

  @ApiProperty()
  occurredAt!: Date;

  @ApiProperty({ type: [PlatformTenantHistoryChangeDto] })
  changes!: PlatformTenantHistoryChangeDto[];
}

export class PlatformTenantHistoryResponseDto {
  @ApiProperty({ type: [PlatformTenantHistoryEntryDto] })
  data!: PlatformTenantHistoryEntryDto[];
}
