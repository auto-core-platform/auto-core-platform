import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { CustomerBlockOverrideDto } from '../../../common/dto/customer-block-override.dto.js';

export class CollectiveInvoicePreviewQueryDto {
  @ApiProperty({ format: 'uuid', description: 'Invoice recipient.' })
  @IsUUID()
  @MaxLength(36)
  recipientCustomerId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @MaxLength(36)
  siteId!: string;

  @ApiProperty({
    description: 'Calendar month of the deliveries at the site.',
    example: '2026-12',
  })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  @MaxLength(7)
  month!: string;
}

export class IssueCollectiveInvoiceDto extends IntersectionType(
  CollectiveInvoicePreviewQueryDto,
  CustomerBlockOverrideDto,
) {
  @ApiProperty({
    description:
      'Fingerprint of the part as the preview showed it. When the deliveries changed since, the answer is 409 COLLECTIVE_PREVIEW_STALE.',
  })
  @Matches(/^[0-9a-f]{64}$/)
  @MaxLength(64)
  fingerprint!: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      "AUT-4910: owner and admin issue without the customer's order number, with this reason.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  payerReferenceOverrideReason?: string;
}
