import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsIn } from 'class-validator';

export class SortConditionDto {
  @ApiProperty()
  @IsString()
  column: string;

  @ApiProperty()
  @IsIn(['ASC', 'DESC'])
  order: 'ASC' | 'DESC';
}

export class SortDto {
  @ApiProperty({ type: [SortConditionDto] })
  sort: SortConditionDto[];
}
