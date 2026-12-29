import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

const MAX_SORTED_ROWS = 500;

export class ReorderWorkshopTasksDto {
  @ApiProperty({
    type: [String],
    description: 'All task ids of the order in their new order.',
  })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_SORTED_ROWS)
  @IsUUID('all', { each: true })
  taskIds!: string[];
}

export class ReorderWorkshopTaskLinesDto {
  @ApiProperty({
    type: [String],
    description:
      'All line ids of the task in their new order; cancelled lines may be left out.',
  })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_SORTED_ROWS)
  @IsUUID('all', { each: true })
  lineIds!: string[];
}
