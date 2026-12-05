import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AddWorkshopNoticeTaskDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Open campaign or recall notice of the order vehicle.',
  })
  @IsUUID()
  notice_id!: string;
}
