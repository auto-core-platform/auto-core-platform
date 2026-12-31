import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { IsUUID, MaxLength } from 'class-validator';
import { UnbilledDeliveriesQueryDto } from '../../dto/unbilled-deliveries-query.dto.js';
import {
  CollectivePreviewNamedDto,
  CollectivePreviewSummaryDto,
} from './collective-invoice-preview.dto.js';
import { CollectiveInvoicePreviewQueryDto } from './issue-collective-invoice.dto.js';

export class CollectiveInvoiceOverviewQueryDto extends IntersectionType(
  PickType(CollectiveInvoicePreviewQueryDto, ['month'] as const),
  UnbilledDeliveriesQueryDto,
) {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @MaxLength(36)
  legalEntityId!: string;
}

/** One invoice that could be issued. */
export class CollectiveOverviewRowDto extends CollectivePreviewSummaryDto {
  @ApiProperty({ type: () => CollectivePreviewNamedDto })
  recipient!: CollectivePreviewNamedDto;

  @ApiProperty({ type: () => CollectivePreviewNamedDto })
  site!: CollectivePreviewNamedDto;

  @ApiProperty({
    description: 'Place among the invoices of this recipient and site.',
    example: 1,
  })
  part_number!: number;

  @ApiProperty({
    description:
      'More than 1 only above 250 deliveries or 1,000 lines of one recipient and site.',
    example: 1,
  })
  part_count!: number;

  @ApiProperty({
    description:
      'Net of the goods that came back from the deliveries of this invoice. A delivery that came back completely is not part of the invoice and is not counted.',
    example: '72.00',
  })
  returned_net!: string;

  @ApiProperty({ description: 'The month is over at the site.' })
  month_finished!: boolean;

  @ApiProperty({
    description:
      'With an invoice of today the VAT may have to be reported for an earlier month.',
  })
  vat_may_belong_to_old_month!: boolean;
}

/** AUT-4540: what one company could bill for a month. */
export class CollectiveInvoiceOverviewDto {
  @ApiProperty({ example: '2026-12' })
  month!: string;

  @ApiProperty({
    description: 'The last page when a later one was asked for.',
  })
  page!: number;

  @ApiProperty({ description: 'At least 1.' })
  page_count!: number;

  @ApiProperty({
    description: 'Groups of recipient and site of all pages.',
  })
  group_count!: number;

  @ApiProperty({
    type: () => [CollectiveOverviewRowDto],
    description: 'One row per invoice, by recipient, site and part.',
  })
  rows!: CollectiveOverviewRowDto[];
}
