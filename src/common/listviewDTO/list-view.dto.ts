import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { DateBetweenDto } from './date-between.dto';
import { FilterConditionDto } from './filters.dto';
import { PaginationDto } from './pagination.dto';
import { RangeFilterDto } from './range-filter.dto';
import { SearchDto } from './search.dto';
import { SortConditionDto } from './sorting.dto';

export class ListViewDto {
  @ApiProperty({
    type: [SearchDto],
    description: 'Search criteria',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SearchDto)
  search?: SearchDto[];

  @ApiProperty({
    type: [FilterConditionDto],
    description: 'Filter conditions',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterConditionDto)
  filters?: FilterConditionDto[];

  @ApiProperty({
    type: [SortConditionDto],
    description: 'Sorting conditions',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SortConditionDto)
  sort?: SortConditionDto[];

  @ApiProperty({
    type: PaginationDto,
    description: 'Pagination data',
    required: false,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaginationDto)
  pagination?: PaginationDto;

  @ApiProperty({
    type: [String],
    description: 'Columns to be retrieved',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  visible_columns?: string[];

  @ApiProperty({
    description: 'Cursor pagination token (for infinite scroll)',
    required: false,
  })
  @IsOptional()
  cursor?: any; // NEW: opaque keyset token (string). Legacy object cursors also accepted.

  // ---- Unified keyset pagination contract (used by the shared core) ----
  @ApiProperty({
    description: 'Cursor direction: next | prev',
    required: false,
  })
  @IsOptional()
  @IsString()
  direction?: 'next' | 'prev';

  @ApiProperty({
    description: 'Numbered jump target (offset path)',
    required: false,
  })
  @IsOptional()
  @IsInt()
  page?: number;

  @ApiProperty({
    description: 'Fetch the last page cheaply (reverse-sort)',
    required: false,
  })
  @IsOptional()
  jumpToLast?: boolean;

  @ApiProperty({
    description:
      'Date-range check. Adds `:date BETWEEN start_date AND end_date` filter',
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

  @ApiProperty({
    type: [Number],
    description: 'IDs of selected rows to fetch/export',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  ids?: number[];

  @ApiProperty({
    description: 'Known total from previous page — skips COUNT(*)',
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  knownTotal?: number;

  @ApiProperty({
    required: false,
    description: 'Flag to fetch last page without cursor logic',
  })
  @IsOptional()
  isLastPageMode?: boolean;

  @ApiProperty({
    required: false,
    description: 'Fetch all matching items (bypass pagination)',
  })
  @IsOptional()
  getAll?: boolean;




  // Software category page only: list subscription software too
  @IsOptional()
  @IsBoolean()
  include_subscriptions?: boolean;

  // ======================
  // User Id
  // ======================
  @IsOptional()
  @IsNumber()
  user_id: number;

  @ApiHideProperty()
  @IsOptional()
  schema?: any;

  @ApiHideProperty()
  @IsOptional()
  login_user_id?: any;
}
