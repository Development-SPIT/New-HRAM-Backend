import { Type } from 'class-transformer';
import {
  IsString,
  IsEmail,
  IsOptional,
  IsPhoneNumber,
  IsNumber,
  IsBoolean,
  IsObject,
  ValidateNested,
  IsIn,
  IsDateString,
} from 'class-validator';

class AddressDto {
  @IsString()
  @IsOptional()
  street: string;

  @IsString()
  @IsOptional()
  city: string;

  @IsString()
  @IsOptional()
  state: string;

  @IsString()
  @IsOptional()
  postalCode: number

  @IsString()
  @IsOptional()
  landmark: string;

  @IsString()
  @IsOptional()
  country: string;
}

export class OrganizationResponseDto {

  @IsNumber()
  @IsOptional()
  organization_profile_id: number;

  // IDs to keep from your original model
  @IsNumber()
  @IsOptional()
  user_id: number;

  @IsNumber()
  @IsOptional()
  industry_type_id: number;

  @IsNumber()
  @IsOptional()
  department_id: number;

  @IsNumber()
  @IsOptional()
  designation_id: number;

  @IsNumber()
  @IsOptional()
  role_id: number;

  @IsNumber()
  @IsOptional()
  organization_id: number;

  @IsString()
  @IsOptional()
  organizationName: string;

  @IsString()
  @IsOptional()
  contactNumber: string

  @IsString()
  @IsOptional()
  email: string;

  @IsString()
  @IsOptional()
  hqAddress: string;

  @IsObject()
  @ValidateNested()
  @Type(() => AddressDto)
  hqAddressFields: AddressDto;

  @IsString()
  @IsOptional()
  industryType: string;

  @IsDateString()
  @IsOptional()
  establishedDate: string;

  @IsString()
  @IsOptional()
  website: string;

  @IsString()
  @IsOptional()
  financialYear: string;

  @IsString()
  @IsOptional()
  baseCurrency: string;

  @IsString()
  @IsOptional()
  dateFormat: string;

  @IsString()
  @IsOptional()
  timeZone: string;

  @IsString()
  @IsOptional()
  gstNumber: string;

  // Primary Contact
  @IsString()
  @IsOptional()
  primaryContactName: string;

  @IsEmail()
  @IsOptional()
  primaryContactEmail: string;

  @IsNumber()
  @IsOptional()
  primaryContactPhone: string

  @IsString()
  @IsOptional()
  primaryContactRole: string;

  // Billing Contact
  @IsString()
  @IsOptional()
  billingContactName: string;

  @IsEmail()
  @IsOptional()
  billingContactEmail: string;

  @IsNumber()
  @IsOptional()
  billingContactPhone: string;

  // @IsString()
  // @IsOptional()
  // billingContactRole: string;

  // Appearance
  @IsIn(['light', 'dark'])
  @IsOptional()
  themeMode: string;

  @IsString()
  @IsOptional()
  customThemeColor: string;

  @IsString()
  @IsOptional()
  logo: string;


  @IsString()
  @IsOptional()
  logoPreviewBase64: string
  
  
  @IsString()
  @IsOptional()
  role_name: string;
}
