import { IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class GetRolesByPermissionDto {

  @ApiProperty()
  @IsString()
  module_code: string;

  @ApiProperty()
  @IsString()
  submodule_code: string;

  @ApiProperty()
  @IsString()
  action_code: string;

  @ApiProperty()
  @IsString()
  @IsOptional()
  domain_code?: string;
}