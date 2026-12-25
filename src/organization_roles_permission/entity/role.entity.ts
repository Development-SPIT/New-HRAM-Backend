import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';

import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { RoleType } from 'src/roles_permissions/entities/roles_permission.entity';

@Entity('organization_roles')
export class Roles {

  // ---------------- PRIMARY KEY ----------------

  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'role_id', type: 'integer' })
  role_id: number;

  // ---------------- BASIC FIELDS ----------------

  @ApiProperty()
  @Column({
    name: 'role_name',
    type: 'varchar',
    length: 255,
  })
  role_name: string;

  @ApiProperty({
    required: false,
  })
  @Column({
    name: 'role_description',
    type: 'text',
    nullable: true,
  })
  role_description?: string;

  // ---------------- ROLE TYPE ENUM ----------------

  @ApiProperty({
    enum: RoleType,
  })
  @Column({
    type: 'enum',
    enum: RoleType,
    enumName: 'role_type_enum',
    default: RoleType.SYSTEM,
  })
  role_type: RoleType;

  // ---------------- STATUS FLAGS ----------------

  @ApiProperty()
  @Column({
    name: 'is_active',
    type: 'boolean',
    default: true,
  })
  is_active: boolean;

  @ApiProperty()
  @Column({
    name: 'is_deleted',
    type: 'boolean',
    default: false,
  })
  is_deleted: boolean;

  @ApiProperty()
  @Column({
    name: 'is_compulsary',
    type: 'boolean',
    default: false,
  })
  is_compulsary: boolean;

  @ApiProperty()
  @Column({
    name: 'is_outside_organization',
    type: 'boolean',
    default: false,
  })
  is_outside_organization: boolean;

  // ---------------- CREATED BY ----------------

  @ApiProperty({ required: false })
  @Column({
    name: 'created_by',
    type: 'integer',
    nullable: true,
  })
  created_by: number;

  @ApiProperty({ type: () => User, required: false })
  @ManyToOne(() => User, (user) => user.createdRoles, { nullable: true })
  @JoinColumn({ name: 'created_by' })
  createdBy: User;

  // ---------------- TIMESTAMPS ----------------

  @ApiProperty()
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  createdAt: Date;

  @ApiProperty()
  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  updatedAt: Date;

  @ApiProperty({ type: () => [User], required: false })
  @OneToMany(() => User, (user) => user.role)
  users: User[];
}
