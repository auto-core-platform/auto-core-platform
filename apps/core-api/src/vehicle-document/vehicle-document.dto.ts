import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleDocumentCategory } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class UploadVehicleDocumentDto {
  @ApiPropertyOptional({ enum: VehicleDocumentCategory })
  @IsOptional()
  @IsEnum(VehicleDocumentCategory)
  category?: VehicleDocumentCategory;
}

export class SetVehicleDocumentCategoryDto {
  @ApiProperty({ enum: VehicleDocumentCategory })
  @IsEnum(VehicleDocumentCategory)
  category!: VehicleDocumentCategory;
}

export class VehicleDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: VehicleDocumentCategory })
  category!: VehicleDocumentCategory;
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() uploadedAt!: Date;
  @ApiProperty({ type: String, nullable: true })
  uploadedBy!: string | null;
  @ApiProperty({ type: Date, nullable: true })
  deletedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true })
  deletedBy!: string | null;
}

export class WorkshopOrderPhotoDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CHECK_IN', 'TASK'] })
  source!: 'CHECK_IN' | 'TASK';
  @ApiProperty({ type: String, nullable: true })
  taskTitle!: string | null;
  @ApiProperty() mimeType!: string;
  @ApiProperty() uploadedAt!: Date;
  @ApiProperty({ type: String, nullable: true })
  uploadedBy!: string | null;
}

export class WorkshopOrderDocumentsDto {
  @ApiProperty({ type: [VehicleDocumentDto] })
  documents!: VehicleDocumentDto[];

  @ApiProperty({ type: [WorkshopOrderPhotoDto] })
  photos!: WorkshopOrderPhotoDto[];
}
