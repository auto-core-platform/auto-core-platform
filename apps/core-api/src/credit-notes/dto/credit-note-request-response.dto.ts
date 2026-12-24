import { ApiProperty } from '@nestjs/swagger';
import { CreditNoteRequestStatus, CreditNoteStatus } from '@prisma/client';

export class CreditNoteRequestLineDto {
  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, nullable: true })
  quantity!: string | null;

  @ApiProperty({ type: String, nullable: true })
  netAmount!: string | null;
}

export class CreditNoteRequestResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  invoiceId!: string;

  @ApiProperty({ type: String, nullable: true })
  invoiceNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customerName!: string | null;

  @ApiProperty({
    enum: CreditNoteRequestStatus,
    enumName: 'CreditNoteRequestStatus',
  })
  status!: CreditNoteRequestStatus;

  @ApiProperty({ enum: ['FULL', 'PARTIAL'] })
  mode!: 'FULL' | 'PARTIAL';

  @ApiProperty()
  reason!: string;

  @ApiProperty({
    description:
      'Margin-scheme invoice: each line `netAmount` is a gross price reduction.',
  })
  amountsAreGross!: boolean;

  @ApiProperty({ type: [CreditNoteRequestLineDto] })
  lines!: CreditNoteRequestLineDto[];

  @ApiProperty({ description: 'Gross value at the time of the request.' })
  totalGross!: string;

  @ApiProperty({ type: String, nullable: true })
  requestedByName!: string | null;

  @ApiProperty()
  requestedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason!: string | null;

  @ApiProperty({ type: String, nullable: true })
  creditNoteId!: string | null;

  @ApiProperty({
    enum: CreditNoteStatus,
    enumName: 'CreditNoteStatus',
    nullable: true,
  })
  creditNoteStatus!: CreditNoteStatus | null;

  @ApiProperty({ type: String, nullable: true })
  creditNumber!: string | null;
}

export class OpenCreditNoteRequestsResponseDto {
  @ApiProperty({ type: [CreditNoteRequestResponseDto] })
  data!: CreditNoteRequestResponseDto[];

  @ApiProperty({
    description: 'All open requests of the site, also past `data`.',
  })
  total!: number;
}
