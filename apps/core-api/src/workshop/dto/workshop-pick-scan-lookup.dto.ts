import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class WorkshopPickScanCodeQueryDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  code!: string;
}

export class WorkshopPickScanPartDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;
}

export class WorkshopPickScanCodeResponseDto {
  @ApiProperty({ type: () => WorkshopPickScanPartDto, nullable: true })
  part!: WorkshopPickScanPartDto | null;
}
