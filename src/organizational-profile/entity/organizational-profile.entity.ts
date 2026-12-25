import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsEmail,
  IsNumber,
  IsInt,
  Length,
  Matches,
  IsUrl,
  IsDateString,
} from 'class-validator';
import { User } from './organizational-user.entity';
import { IndustryTypes } from '../public_schema_entity/industry-types.entity';

@Entity('organizational_profile')
export class OrganizationalProfile {
  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'organization_profile_id' })
  organization_profile_id: number;

  // ---------------- BASIC INFO ----------------

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Organization name is required' })
  @Length(1, 255)
  @Column({ type: 'varchar', length: 255 })
  org_name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ nullable: true })
  industry_type_id: number;

  @OneToOne(() => IndustryTypes)
  @JoinColumn({ name: 'industry_type_id' })
  industry_type: IndustryTypes;

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 500)
  @Column({ type: 'varchar', length: 500, nullable: true })
  organization_address: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'Invalid organization email format' })
  @Length(0, 200)
  @Column({ type: 'varchar', length: 200, nullable: true })
  email: string;

  // ---------------- ADDRESS ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 100)
  @Column({ type: 'varchar', length: 100, nullable: true })
  city: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'Pincode must be numeric' })
  @Column({ type: 'integer', nullable: true })
  pincode: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 100)
  @Column({ type: 'varchar', length: 100, nullable: true })
  state: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 100)
  @Column({ type: 'varchar', length: 100, nullable: true })
  country: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[0-9]{10}$/, { message: 'Mobile number must be 10 digits' })
  @Column({ type: 'varchar', length: 10, nullable: true })
  mobile_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[0-9]{10}$/, { message: 'Alternate contact must be 10 digits' })
  @Column({ type: 'varchar', length: 10, nullable: true })
  org_alt_contact_number: string;


@ApiPropertyOptional()
@IsOptional()
@Column({ type: 'text', nullable: true })
street: string;

@ApiPropertyOptional()
@IsOptional()
@Column({ type: 'text', nullable: true })
landmark: string;


  // ---------------- FINANCIAL / SETTINGS ----------------

  @ApiProperty()
  @IsString()
  @Length(3, 3)
  @Column({ type: 'char', length: 3, default: 'INR' })
  base_currency: string;

  @ApiProperty()
  @Column({ type: 'varchar', length: 20, default: 'April-March' })
  financial_year: string;

  @ApiProperty()
  @Column({ type: 'varchar', length: 20, default: 'DD/MM/YYYY' })
  dateformat: string;

  @ApiProperty()
  @Column({ type: 'varchar', length: 50, default: 'Asia/Kolkata' })
  time_zone: string;


  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({}, { message: 'Invalid website URL' })
  @Length(0, 255)
  @Column({ type: 'varchar', length: 255, nullable: true })
  website_url: string;

  // ---------------- TAX / LEGAL ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 20)
  @Column({ type: 'varchar', length: 20, nullable: true })
  gst_no: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 100, nullable: true })
  esi_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 100, nullable: true })
  lin_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 100, nullable: true })
  pan_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 100, nullable: true })
  tan_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 100, nullable: true })
  pf_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'varchar', length: 20, nullable: true })
  report_basis: string;

  // ---------------- DATES ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Column({ type: 'date', nullable: true })
  established_date: Date;

  // ---------------- TENANT ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ nullable: true })
  tenant_org_id: number;

  @OneToMany(() => User, (user) => user.organization)
  users: User[];

  // ---------------- PROFILE UI SETTINGS ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  org_profile_image_address: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Length(0, 200)
  @Column({ type: 'varchar', length: 200, nullable: true })
  billingContactName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @Length(0, 200)
  @Column({ type: 'varchar', length: 200, nullable: true })
  billingContactEmail: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[0-9]{10}$/, { message: 'Billing contact phone must be 10 digits' })
  @Column({ type: 'varchar', length: 10, nullable: true })
  billingContactPhone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  themeMode: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  customThemeColor: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  logo: string;

   // ---------------- other settings ----------------

   @ApiPropertyOptional()
   @IsOptional()
   @Column({ type: 'jsonb', nullable: true })
   othersetting: Record<string, any>;

  // ---------------- TIMESTAMPS ----------------

  @ApiProperty()
  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  created_at: Date;

  @ApiProperty()
  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updated_at: Date;

  // ---------------- DESIGNATION / DESCRIPTION ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  desg_description: string;






}
