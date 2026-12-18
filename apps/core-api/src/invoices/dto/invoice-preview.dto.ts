import { ApiProperty } from '@nestjs/swagger';

export class InvoicePreviewDto {
  @ApiProperty({
    description: 'Customer document as HTML for a sandboxed frame.',
  })
  html!: string;

  @ApiProperty({ description: 'True for a draft: watermarked, no number.' })
  draft!: boolean;
}
