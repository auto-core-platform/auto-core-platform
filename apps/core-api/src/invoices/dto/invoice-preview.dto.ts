import { ApiProperty } from '@nestjs/swagger';

export class InvoicePreviewDto {
  @ApiProperty({
    type: [String],
    description: 'Page images of the customer document as data URLs.',
  })
  pages!: string[];

  @ApiProperty({ description: 'True for a draft: watermarked, no number.' })
  draft!: boolean;
}
