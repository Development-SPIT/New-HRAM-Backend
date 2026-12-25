import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsArray, ValidateNested, IsString, IsNumber, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';

export class PolicyAttrDto {
  @ApiProperty()
  @IsNumber()
  moduleId: number;

  @ApiProperty()
  @IsNumber()
  submoduleId: number;

  @ApiProperty()
  @IsString()
  attrKey: string;

  @ApiProperty()
  @IsString()
  attrValue: string;

  @ApiProperty()
  @IsString()
  attrType: 'array' | 'range' | 'dateRange' | 'exact';

  @ApiProperty()
  @IsBoolean()
  isRequired: boolean;
}

export class ActionDto {
  @ApiProperty()
  @IsNumber()
  id: number;

  @ApiProperty()
  @IsString()
  code: string;

  @ApiProperty()
  @IsBoolean()
  isAllowed: boolean;

  @ApiPropertyOptional({ type: [PolicyAttrDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PolicyAttrDto)
  attrs?: PolicyAttrDto[];
}

export class SubModuleDto {
  @ApiProperty()
  @IsNumber()
  id: number;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty({ description: 'Actions', type: [ActionDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActionDto)
  actions: ActionDto[];
}

export class ModuleDto {
  @ApiProperty()
  @IsNumber()
  id: number;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty({ description: 'Submodules', type: [SubModuleDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubModuleDto)
  submodules: SubModuleDto[];
}


export class RoleDataDto {

  @ApiProperty()
  @IsNumber()
  id: number;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsBoolean()
  isExternal: boolean;

  @ApiProperty()
  @IsBoolean()
  is2FA: boolean;

  @ApiProperty()
  @IsOptional()
  @IsString()
  type?: string;
}


export class UpsertMultiplePoliciesNestedDto {
  @ApiProperty()
  @IsNumber()
  roleId: number;

  @ApiProperty({type: [ModuleDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModuleDto)
  modules: ModuleDto[];


  @ApiProperty({  type: [PolicyAttrDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PolicyAttrDto)
  attrs: PolicyAttrDto[];



   @ApiProperty({  type: RoleDataDto })
  @ValidateNested()
  @Type(() => RoleDataDto)
  roleData: RoleDataDto;
}
