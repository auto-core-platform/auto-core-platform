import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AttachWarrantyClaimPhotoDto {
  @ApiProperty({ description: 'A photo of the claim’s workshop order.' })
  @IsUUID()
  mediaId!: string;
}

export class WarrantyClaimDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() uploadedAt!: Date;
  @ApiProperty({ type: String, nullable: true })
  uploadedBy!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The order photo this file was copied from.',
  })
  sourceMediaId!: string | null;
  @ApiProperty({
    description:
      'False for files sent with the submission and on a closed claim.',
  })
  removable!: boolean;
}

export class WarrantyClaimDocumentListDto {
  @ApiProperty({ type: [WarrantyClaimDocumentDto] })
  data!: WarrantyClaimDocumentDto[];
}
