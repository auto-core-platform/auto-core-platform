import { ApiProperty } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { TyreSetResponseDto } from './tyre-set.dto.js';

export class TyreSetListEnvelopeDto {
  @ApiProperty({ type: [TyreSetResponseDto] })
  data!: TyreSetResponseDto[];
}

export class TyreSetPaginatedResponseDto {
  @ApiProperty({ type: [TyreSetResponseDto] })
  data!: TyreSetResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class TyreSetCursorPageResponseDto {
  @ApiProperty({ type: [TyreSetResponseDto] })
  data!: TyreSetResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}
