import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const AUDIT_INTEGRITY_STATUSES = ['OK', 'BROKEN', 'UNCHECKED'] as const;
export type AuditIntegrityStatus = (typeof AUDIT_INTEGRITY_STATUSES)[number];

export class AuditIntegrityResponseDto {
  @ApiProperty({
    enum: AUDIT_INTEGRITY_STATUSES,
    description:
      'OK when every entry of the hash chain verifies; UNCHECKED when no check ran yet',
  })
  status!: AuditIntegrityStatus;

  @ApiProperty({ description: 'Entries verified before the check ended' })
  checkedEntries!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'When the last check ran (ISO 8601), null when none ran yet',
  })
  checkedAt!: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Chain position of the first broken entry, null when OK',
  })
  firstBrokenIndex?: number | null;

  @ApiProperty({ description: 'Minimum retention of audit entries in years' })
  retentionYears!: number;
}
