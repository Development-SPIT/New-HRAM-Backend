import {
  Entity,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Column,
  Unique,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { User } from './organizational-user.entity';
import { Department } from './department.entity';

@Entity('designations')
@Unique(['designation_name'])
export class Designations {

  @ApiProperty()
  @PrimaryGeneratedColumn({ name: 'designation_id' })
  designation_id: number;

  @ApiProperty()
  @Column({ name: 'designation_name', type: 'varchar', length: 150 })
  designation_name: string;

  @ApiProperty()
  @Column({ name: 'desg_description', type: 'text', nullable: true })
  desg_description: string;

  @ApiProperty()
  @Column({ name: 'created_by_id', type: 'int', nullable: true })
  created_by_id: number;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by_id', referencedColumnName: 'user_id' })
  createdBy: User;

  @ApiProperty({required: false })
  @Column({ name: 'parent_department', type: 'int', nullable: true })
  parent_department: number;

  @ManyToOne(() => Department)
  @JoinColumn({ name: 'parent_department', referencedColumnName: 'department_id' })
  parentDepartment: Department;

  @ApiProperty()
  @Column({
    name: 'created_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  createdAt: Date;

  @ApiProperty()
  @Column({
    name: 'updated_at',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  updatedAt: Date;

  @ApiProperty()
  @Column({ name: 'is_active', type: 'smallint', default: 1 })
  is_active: number;

  @ApiProperty()
  @Column({ name: 'is_deleted', type: 'smallint', default: 0 })
  is_deleted: number;
}
