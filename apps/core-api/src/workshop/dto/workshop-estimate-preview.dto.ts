import { ApiProperty } from '@nestjs/swagger';

export class WorkshopEstimatePreviewDto {
  @ApiProperty({
    type: [String],
    description:
      'PNG pages (data URLs) of the unsent draft with the draft watermark.',
  })
  pages!: string[];
}
