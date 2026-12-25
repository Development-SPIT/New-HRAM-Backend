import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsOptional, ValidateNested, IsString, IsNumber, IsInt } from 'class-validator';
import { SearchDto } from './search.dto';
import { FilterConditionDto, FilterDto } from './filters.dto';
import { SortConditionDto, SortDto } from './sorting.dto';
import { PaginationDto } from './pagination.dto';
import { ColumnVisibilityDto } from './column-visibility.dto';
import { DateBetweenDto } from './date-between.dto';
import { RangeFilterDto } from './range-filter.dto';

export class ListViewDtoForExcleExport {
  @ApiProperty({ type: [SearchDto], description: 'Search criteria', required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SearchDto)
  search?: SearchDto[];

  @ApiProperty({ type: [FilterConditionDto], description: 'Filter conditions', required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterConditionDto)
  filters?: FilterConditionDto[];

  @ApiProperty({ type: [SortConditionDto], description: 'Sorting conditions', required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SortConditionDto)
  sort?: SortConditionDto[];


  @ApiProperty({ type: PaginationDto, description: 'Pagination data', required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaginationDto)
  pagination?: PaginationDto;

  @ApiProperty({ type: [String], description: 'Columns to be retrieved', required: false })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  visible_columns?: string[];

  // @ApiProperty({ description: 'Cursor for pagination' })
  // @IsOptional()
  // @IsString()
  // cursor?: string;

  @ApiProperty({
    description: 'Date-range check. Adds `:date BETWEEN start_date AND end_date` filter',
    type: DateBetweenDto,
    required: false,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => DateBetweenDto)
  date_between?: DateBetweenDto;

  @ApiProperty({
    type: [RangeFilterDto],
    description: 'Numeric range filters (e.g. amount, age, balance)',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RangeFilterDto)
  range_filters?: RangeFilterDto[];

  @ApiProperty({ type: [Number], description: 'IDs of selected rows to fetch/export', required: false })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  ids?: number[];


  @ApiProperty({ type: [Number], description: 'IDs of selected rows to fetch/export', required: false })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  selectedIds?: number[];

  @ApiProperty({ description: 'Select all matching rows across all pages', required: false })
  @IsOptional()
  isSelectAll?: boolean;

  @ApiProperty({ type: [Number], description: 'IDs of rows excluded when select all is active', required: false })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  excludeIds?: number[];
}

