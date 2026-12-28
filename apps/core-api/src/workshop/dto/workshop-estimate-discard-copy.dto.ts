import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import {
  CreateWorkshopEstimateQuoteDto,
  WorkshopEstimateQuoteResponseDto,
} from './create-workshop-estimate-quote.dto.js';

/** AUT-3893: what discarding a draft would offer. */
export class WorkshopEstimateDiscardPreviewDto {
  @ApiProperty({
    description:
      'The order is empty and was only created for this estimate, so it can be cancelled with it.',
  })
  orderCancellable!: boolean;

  @ApiProperty()
  orderNumber!: string;
}

export class DiscardWorkshopEstimateDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  cancelEmptyOrder?: boolean;
}

export class DiscardWorkshopEstimateResponseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty()
  orderCancelled!: boolean;
}

/** AUT-3893: the customer and vehicle the positions of an estimate are copied to. */
export class CopyWorkshopEstimateDto extends CreateWorkshopEstimateQuoteDto {}

export class WorkshopEstimatePriceChangeDto {
  @ApiProperty()
  description!: string;

  @ApiProperty({ description: 'Net unit price after discount, two decimals.' })
  previousUnitPrice!: string;

  @ApiProperty()
  unitPrice!: string;
}

export class CopyWorkshopEstimateResponseDto extends WorkshopEstimateQuoteResponseDto {
  @ApiProperty({ type: () => [WorkshopEstimatePriceChangeDto] })
  priceChanges!: WorkshopEstimatePriceChangeDto[];
}
