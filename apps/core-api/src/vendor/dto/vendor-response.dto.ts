import { ApiProperty } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { BrandResponseDto } from '../../brand/dto/brand-response.dto.js';

export class VendorResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  account_number!: string;

  @ApiProperty({ type: [BrandResponseDto], required: false })
  supportedBrands?: BrandResponseDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class VendorPaginatedResponseDto {
  @ApiProperty({ type: [VendorResponseDto] })
  data!: VendorResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class VendorCursorPageResponseDto {
  @ApiProperty({ type: [VendorResponseDto] })
  data!: VendorResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}
