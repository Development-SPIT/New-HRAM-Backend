import { IsInt, IsOptional, Min, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PaginationDto {
  @ApiProperty()
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty()
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiProperty()
  @IsOptional()
  @IsInt()
  totalRows?: number;

  @ApiProperty()
  @IsOptional()
  @IsInt()
  totalPages?: number;

  @ApiProperty()
  @IsOptional()
  @IsString()
  nextCursor?: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  prevCursor?: string;
}
