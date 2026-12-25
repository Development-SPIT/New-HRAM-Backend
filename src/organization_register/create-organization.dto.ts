import { IsEmail, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, IsPhoneNumber, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateOrganizationDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsNotEmpty()
  @IsString()
  @Matches(/.*[^\d\s].*/, { message: 'companyName cannot contain only digits' })
  companyName: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  @Matches(/^[a-zA-Z\s\-']*[a-zA-Z][a-zA-Z\s\-']*$/, { message: 'firstName must contain at least one letter and can only contain letters, spaces, hyphens, and apostrophes' })
  firstName: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  @Matches(/^[a-zA-Z\s\-']*[a-zA-Z][a-zA-Z\s\-']*$/, { message: 'lastName must contain at least one letter and can only contain letters, spaces, hyphens, and apostrophes' })
  lastName: string;

  @IsNotEmpty()
  @IsEmail()
  businessEmail: string;


  @IsOptional()
  @IsString()
  @IsPhoneNumber()
  phoneNumber?: string;

  @IsNotEmpty()
  @IsString()
  industryName: string;

  @IsNotEmpty()
  industryId: number;

  @IsOptional()
  @IsNumber()
  org_billing_id?: number;
}