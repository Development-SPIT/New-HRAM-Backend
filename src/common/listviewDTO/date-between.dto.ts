import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class DateBetweenDto {
  @ApiPropertyOptional({
     })
  @IsString()
  column: string;

  @ApiPropertyOptional({
   })
  @IsString()
  date: string;

   start?: string;
  end?: string;
}


