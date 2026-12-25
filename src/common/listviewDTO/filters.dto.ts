import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsArray, ValidateNested, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class FilterConditionDto {
  @ApiProperty()
  @IsString()
  column: string;

    @ApiProperty()
  @IsArray()
  @IsString({ each: true })
  values: string[];
}

export class FilterDto {
  @ApiProperty({ type: [FilterConditionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterConditionDto)
  filters?: FilterConditionDto[];
}