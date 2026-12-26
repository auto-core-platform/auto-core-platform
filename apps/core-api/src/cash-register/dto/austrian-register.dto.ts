import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsString, Matches } from 'class-validator';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

/** The FinanzOnline register web service user. Sent to the provider, never stored. */
export class FinanzOnlineUserDto {
  @ApiProperty({ writeOnly: true, description: 'Participant ID (8-12)' })
  @trim
  @IsString()
  @Matches(/^[0-9A-Za-z]{8,12}$/)
  participantId!: string;

  @ApiProperty({ writeOnly: true, description: 'Web service user ID (5-12)' })
  @trim
  @IsString()
  @Matches(/^[0-9A-Za-z]{5,12}$/)
  userId!: string;

  @ApiProperty({ writeOnly: true, description: 'PIN (5-128)' })
  @IsString()
  @Matches(/^\S{5,128}$/)
  pin!: string;
}

export class FinanzOnlineStatusDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: string | null;
}

export class RegisterExportQueryDto {
  @ApiProperty({ format: 'date', example: '2026-01-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @ApiProperty({ format: 'date', example: '2026-03-31' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;

  @ApiProperty({
    enum: ['log', 'receipts'],
    description: 'The data log (DEP), or the receipt contents with line texts.',
  })
  @IsIn(['log', 'receipts'])
  part!: 'log' | 'receipts';
}

export class RegisterReceiptDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: [
      'INITIALIZATION',
      'MONTHLY_CLOSE',
      'YEARLY_CLOSE',
      'DECOMMISSION',
      'SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE',
    ],
  })
  type!:
    | 'INITIALIZATION'
    | 'MONTHLY_CLOSE'
    | 'YEARLY_CLOSE'
    | 'DECOMMISSION'
    | 'SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE';

  @ApiProperty()
  companyName!: string;

  @ApiProperty()
  registerName!: string;

  @ApiProperty({ type: String, nullable: true })
  registerNumber!: string | null;

  @ApiProperty()
  receiptNumber!: string;

  @ApiProperty({ format: 'date-time' })
  signedAt!: string;

  @ApiProperty({ enum: ['PENDING', 'OK', 'FAILED'] })
  check!: 'PENDING' | 'OK' | 'FAILED';

  @ApiProperty({ type: String, nullable: true })
  qrCodeData!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  printedAt!: string | null;
}
