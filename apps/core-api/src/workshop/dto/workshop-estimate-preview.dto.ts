import { ApiProperty } from '@nestjs/swagger';

export class WorkshopEstimatePreviewDto {
  @ApiProperty({
    description:
      'Self-contained HTML of the unsent draft with the draft watermark. Show it in a sandboxed frame.',
  })
  html!: string;
}
