import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AddWorkshopTaskPackageDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Active labor package to expand.',
  })
  @IsUUID()
  packageId!: string;
}

export class AddedPackageLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['LABOR', 'PART', 'FEE'] })
  type!: string;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  qty!: number;

  @ApiProperty()
  unitPrice!: number;
}

export class AddWorkshopTaskPackageResponseDto {
  @ApiProperty({ format: 'uuid' })
  packageVersionId!: string;

  @ApiProperty()
  packageVersion!: number;

  @ApiProperty({ format: 'uuid' })
  packageGroupId!: string;

  @ApiProperty({ type: [AddedPackageLineDto] })
  lines!: AddedPackageLineDto[];

  @ApiProperty()
  lineItemsVersion!: number;
}
