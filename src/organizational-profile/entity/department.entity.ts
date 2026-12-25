import {
  Entity,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { User } from './organizational-user.entity';

@Entity('departments')
export class Department {

  // ---------------- PRIMARY KEY ----------------

  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'department_id', type: 'integer' })
  department_id: number;

  // ---------------- NAME ----------------

  @ApiProperty()
  @Column({ name: 'department_name', type: 'varchar', length: 255 })
  department_name: string;

  // ---------------- DESCRIPTION ----------------

  @ApiProperty()
  @Column({ name: 'dept_description', type: 'text', nullable: true })
  dept_description: string;

  // ---------------- CREATED BY ----------------

  @ApiProperty()
  @Column({ name: 'created_by_id', type: 'integer', nullable: true })
  created_by_id: number;

  @ApiProperty({ type: () => User, required: false })
  @ManyToOne(() => User, (user) => user.user_id, { nullable: true })
  @JoinColumn({ name: 'created_by_id' })
  createdBy: User;

  // ---------------- DEPARTMENT HEAD ----------------

  @ApiProperty({  required: false })
  @Column({ name: 'department_head_id', type: 'integer', nullable: true })
  department_head_id: number;

  @ApiProperty({ type: () => User, required: false })
  @ManyToOne(() => User, (user) => user.user_id, { nullable: true })
  @JoinColumn({ name: 'department_head_id' })
  departmentHead: User;

  // ---------------- LINKED DESIGNATIONS ----------------
  // DB says integer, so keeping it integer (NOT jsonb)

  @ApiProperty({required: false })
  @Column({ name: 'linked_designations', type: 'integer', nullable: true })
  linked_designations: number;

  // ---------------- STATUS FLAGS ----------------

  @ApiProperty()
  @Column({ name: 'is_active', type: 'smallint', default: 1 })
  is_active: number;

  @ApiProperty()
  @Column({ name: 'is_deleted', type: 'smallint', default: 0 })
  is_deleted: number;

  // ---------------- TIMESTAMPS ----------------

  @ApiProperty()
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  created_at: Date;

  @ApiProperty()
  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  updated_at: Date;
}
