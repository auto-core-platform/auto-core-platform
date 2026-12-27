import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class StockPrepFeeCostEntryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lineId!: string;

  @ApiProperty({ minimum: 0, description: 'Cost of the whole line.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  cost!: number;
}

export class SaveStockPrepFeeCostsDto {
  @ApiProperty({ type: [StockPrepFeeCostEntryDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => StockPrepFeeCostEntryDto)
  lines!: StockPrepFeeCostEntryDto[];
}

export class StockPrepFeeCostLineDto {
  @ApiProperty()
  lineId!: string;

  @ApiProperty()
  description!: string;
}

export class StockPrepFeeCostListDto {
  @ApiProperty({
    type: [StockPrepFeeCostLineDto],
    description: 'Fee lines that still need a cost.',
  })
  lines!: StockPrepFeeCostLineDto[];
}
