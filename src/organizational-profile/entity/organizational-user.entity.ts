import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString
} from 'class-validator';

import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { RolesPermission } from 'src/roles_permissions/entities/roles_permission.entity';
import { Branch } from './branches.entity';
import { Department } from './department.entity';
import { Designations } from './designations.entity';
import { OrganizationalProfile } from './organizational-profile.entity';

@Entity('users')
export class User {
  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'user_id' })
  user_id: number;

  // ---------------- BASIC INFO ----------------

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @Column({ nullable: true })
  first_name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Column({ nullable: true })
  middle_name: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @Column({ nullable: true })
  last_name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'date', nullable: true })
  date_of_birth: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'char', length: 1, nullable: true })
  gender: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  blood_group: string;

  // ---------------- CONTACT ----------------

  @ApiProperty()
  @IsEmail()
  @Column({ unique: true })
  users_business_email: string;

  @ApiProperty()
  @IsString()
  @Column({ nullable: true })
  phone_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  user_alternative_contact_number: string;

  // ---------------- ADDRESS ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  street: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  landmark: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  city: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  state: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  zip: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  country: string;

  // ---------------- AUTH ----------------

  @ApiProperty()
  @IsString()
  @Column()
  password: string;

  @ApiProperty()
  @Column({ type: 'char', default: 'N' })
  is_primary_user: string;

  // ---------------- ORGANIZATION ----------------

  @ApiProperty()
  @IsNumber()
  @Column()
  organization_id: number;

  @ManyToOne(() => OrganizationalProfile, (org) => org.users)
  @JoinColumn({
    name: 'organization_id',
    referencedColumnName: 'tenant_org_id',
  })
  organization: OrganizationalProfile;

  // ---------------- ROLE / STRUCTURE ----------------

  @ApiProperty()
  @Column()
  role_id: number;

  @OneToOne(() => RolesPermission)
  @JoinColumn({ name: 'role_id' })
  user_role: RolesPermission;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  department_id: number;

  @OneToOne(() => Department)
  @JoinColumn({ name: 'department_id' })
  user_department: Department;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  designation_id: number;

  @OneToOne(() => Designations)
  @JoinColumn({ name: 'designation_id' })
  user_designation: Designations;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  branch_id: number;

  @OneToOne(() => Branch)
  @JoinColumn({ name: 'branch_id' })
  user_branch: Branch;

  // ---------------- FLAGS ----------------

  @ApiProperty()
  @Column({ type: 'smallint', default: 1 })
  is_active: number;

  @ApiProperty()
  @Column({ type: 'smallint', default: 0 })
  is_deleted: number;

  @ApiProperty()
  @Column({ default: 0 })
  is_department_head: number;

  // ---------------- ARRAYS ----------------

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @Column('integer', { array: true, nullable: true })
  branches: number[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @Column('integer', { array: true, nullable: true })
  branch_access: number[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @Column('text', { array: true, nullable: true })
  favorites_sidebar_menu: string[];

  // ---------------- EMPLOYEE ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  emp_id: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'text', nullable: true })
  profile_image: string;

  // ---------------- LOGIN ----------------

  @ApiProperty()
  @Column()
  register_user_login_id: number;

  @ManyToOne(() => RegisterUserLogin, (r) => r.users)
  @JoinColumn({
    name: 'register_user_login_id',
    referencedColumnName: 'user_id',
  })
  userLogintable: RegisterUserLogin;

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ type: 'timestamp', nullable: true })
  last_login: Date;

  // ---------------- User Pref --------------------
  @Column({
    type: 'jsonb',
    nullable: true,
    default: {},
  })
  theme_preferences: any;

  // ---------------- AUDIT ----------------

  @ApiPropertyOptional()
  @IsOptional()
  @Column({ nullable: true })
  created_by: number;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by' })
  added_by_user: User;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updated_at: Date;

  @ManyToOne(() => Roles, (role) => role.users)
  @JoinColumn({ name: 'role_id' })
  role: Roles;

  @OneToMany(() => Roles, (role) => role.createdBy)
  createdRoles: Roles[];

  // ---------------- ASSET MAPPING ----------------

}
