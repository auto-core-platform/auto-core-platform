import { ApiProperty } from '@nestjs/swagger';
import { SignatureRequestStatus } from '@prisma/client';

/** Result of "Status aktualisieren". Status and times only: no signee, no URL, no document data. */
export class SignatureRefreshResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: SignatureRequestStatus })
  status!: SignatureRequestStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastObservedAt!: string | null;

  @ApiProperty({
    description:
      'False when the request was already final, so autosign was not asked.',
  })
  refreshed!: boolean;
}
