import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateVehicleSaleInternalOrderDto {
  @ApiProperty({
    maxLength: 120,
    description:
      'Title of the task on the internal order, in the language of the user.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  task_title!: string;
}

export class VehicleSaleAccessoryDto {
  @ApiProperty({ format: 'uuid' })
  catalog_item_id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    description: 'Free (unreserved) stock of the sale’s site.',
    example: '2',
  })
  free_stock!: string;

  @ApiProperty({
    description: 'Gross sales price for the buyer of this sale.',
    example: '595.00',
  })
  unit_price_gross!: string;
}
