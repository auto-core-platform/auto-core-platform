import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateWorkshopTaskDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({
    description:
      'AUT-3204: §57a inspection task with the preparation checklist.',
  })
  @IsOptional()
  @IsBoolean()
  isPickerl?: boolean;
}
