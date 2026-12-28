import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class ReassignBoardQueryDto {
  @ApiProperty({ description: 'Absent mechanic (employee) ID' })
  @IsUUID()
  mechanicId!: string;

  @ApiProperty({
    description: 'Board day (YYYY-MM-DD), default today',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  date?: string;
}

export class ReassignBoardMoveDto {
  @ApiProperty()
  @IsUUID()
  orderId!: string;

  @ApiProperty({
    description:
      'Mechanic the caller saw on the order; if it has another one now, nothing is saved',
  })
  @IsUUID()
  expectedMechanicId!: string;

  @ApiProperty({ description: 'Mechanic who takes the order over' })
  @IsUUID()
  mechanicId!: string;

  @ApiProperty({
    description: 'Confirms that open labor time on the order ends',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  endRunningTime?: boolean;
}

export class ReassignBoardDto {
  @ApiProperty({ type: [ReassignBoardMoveDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((move: ReassignBoardMoveDto) => move.orderId)
  @ValidateNested({ each: true })
  @Type(() => ReassignBoardMoveDto)
  moves!: ReassignBoardMoveDto[];
}

export class ReassignBoardResponseDto {
  @ApiProperty()
  moved!: number;
}

export class ReassignPreviewOrderDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledStartAt!: Date | null;

  @ApiProperty({ description: 'Open hours that move with the order' })
  hours!: number;

  @ApiProperty({
    description: 'Labor time is running; moving the order ends it',
  })
  runningTime!: boolean;

  @ApiProperty({ type: String, nullable: true })
  suggestedMechanicId!: string | null;
}

export class ReassignPreviewCandidateDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Present on the board day' })
  present!: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Free hours on the board day',
  })
  freeHours!: number | null;
}

export class ReassignBoardPreviewDto {
  @ApiProperty()
  mechanicName!: string;

  @ApiProperty({ description: 'Last day of the booked absence (YYYY-MM-DD)' })
  leaveUntil!: string;

  @ApiProperty({ type: [ReassignPreviewOrderDto] })
  orders!: ReassignPreviewOrderDto[];

  @ApiProperty({ type: [ReassignPreviewCandidateDto] })
  candidates!: ReassignPreviewCandidateDto[];
}
