import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class ColumnVisibilityDto {
  @ApiProperty()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  visible_columns?: string[];
}
