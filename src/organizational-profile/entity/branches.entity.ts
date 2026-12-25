import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDate,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from './organizational-user.entity';

@Entity('branches')
export class Branch {
  /* -------------------- Primary Key -------------------- */

  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'branch_id' })
  branch_id: number;

  /* -------------------- Branch Details -------------------- */

  @ApiProperty()
  @IsString()
  @Length(1, 255)
  @Column({ name: 'branch_name', length: 255 })
  branch_name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 20)
  @Column({ name: 'gst_no', length: 20, nullable: true })
  gst_no?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Column({ name: 'branch_code', type: 'text', nullable: true })
  branch_code?: string;

  /* -------------------- Address -------------------- */

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 500)
  @Column({ name: 'branch_street', length: 500, nullable: true })
  branch_street?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Column({ name: 'branch_landmark', type: 'text', nullable: true })
  branch_landmark?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 100)
  @Column({ name: 'city', length: 100, nullable: true })
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 100)
  @Column({ name: 'state', length: 100, nullable: true })
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 100)
  @Column({ name: 'country', length: 100, nullable: true })
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ name: 'pincode', nullable: true })
  pincode?: number;

  /* -------------------- City and Country IDs -------------------- */

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ name: 'city_id', nullable: true })
  city_id?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ name: 'country_id', nullable: true })
  country_id?: number;

  /* -------------------- Contact -------------------- */

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(10, 10)
  @Column({ name: 'contact_number', length: 10, nullable: true })
  contact_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(10, 10)
  @Column({
    name: 'alternative_contact_number',
    length: 10,
    nullable: true,
  })
  alternative_contact_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @Column({ name: 'branch_email', type: 'text', nullable: true })
  branch_email?: string;

  /* -------------------- Dates -------------------- */

  @ApiPropertyOptional()
  @IsOptional()
  @IsDate()
  @Column({ name: 'established_date', type: 'date', nullable: true })
  established_date?: Date;

  /* -------------------- Status -------------------- */

  @ApiProperty()
  @IsInt()
  @Column({ name: 'is_active', type: 'smallint', default: 1 })
  is_active: number;

  @ApiProperty()
  @IsInt()
  @Column({ name: 'is_deleted', type: 'smallint', default: 0 })
  is_deleted: number;

  /* -------------------- Relations -------------------- */

  @ApiPropertyOptional({ description: 'Primary user of the branch' })
  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'primary_user_id' })
  primary_user?: User;

  @ApiPropertyOptional({ description: 'User who created the branch' })
  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'created_by' })
  created_by_user?: User;

  /* -------------------- Audit -------------------- */

  @ApiProperty()
  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  created_at: Date;

  @ApiProperty()
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updated_at: Date;

  @ApiPropertyOptional()
  @Column({ name: 'occupancy_type_code', type: 'varchar', length: 50, nullable: true })
  occupancy_type_code: string;

  // -------------------- Missing FK Columns --------------------

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Column({ name: 'created_by', nullable: true })
  created_by?: number;


}


