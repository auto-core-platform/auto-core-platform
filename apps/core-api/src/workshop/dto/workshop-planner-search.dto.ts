import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { MAX_WORKSHOP_ORDER_SEARCH_LENGTH } from '../workshop-order-list-search.helpers.js';

/** Longest accepted instant, e.g. "2026-01-12T00:00:00.000+01:00". */
const MAX_INSTANT_LENGTH = 40;

export class PlannerSearchQueryDto {
  @ApiProperty({ minLength: 2, maxLength: MAX_WORKSHOP_ORDER_SEARCH_LENGTH })
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_WORKSHOP_ORDER_SEARCH_LENGTH)
  q!: string;

  @ApiProperty({
    description: 'Start of the range the planner shows.',
    maxLength: MAX_INSTANT_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_INSTANT_LENGTH)
  from!: string;

  @ApiProperty({
    description: 'End of the range the planner shows.',
    maxLength: MAX_INSTANT_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_INSTANT_LENGTH)
  to!: string;
}

export class PlannerSearchHitDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  scheduledStartAt!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  customerName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  plate!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  vehicleName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  reportedIssue!: string | null;

  @ApiProperty({
    description:
      'True when the order has a card on the planner (active and with a bay).',
  })
  onPlanner!: boolean;
}

export class PlannerSearchResponseDto {
  @ApiProperty({
    type: [String],
    description: 'Matching orders with a card in the shown range.',
  })
  visibleOrderIds!: string[];

  @ApiProperty({
    type: [PlannerSearchHitDto],
    description:
      'Matching appointments without a card in the shown range: next ones first, then past ones, newest first.',
  })
  hits!: PlannerSearchHitDto[];

  @ApiProperty({ description: 'More appointments match than are listed.' })
  hasMore!: boolean;
}
