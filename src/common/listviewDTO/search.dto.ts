import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsArray, IsOptional, IsNotEmpty } from 'class-validator';

export class SearchDto {
    @ApiProperty()

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  columns?: string[];

  @ApiProperty({ 
   required:false 
  })
  @IsArray()
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  values: string[];
}