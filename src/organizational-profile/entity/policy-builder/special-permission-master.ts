import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

// ✅ Enum in same file
export enum SpecialPermissionAttributeEnum {
  ARRAY = 'array',
  RANGE = 'range',
  DATE_RANGE = 'dateRange',
  EXACT = 'exact',
}

// Optional relations (remove if not needed)
import { Module } from './module.entity';
import { SubModule } from './submodule.entity';

@Entity({ name: 'special_permissions_master' }) 
export class SpecialPermissionsMaster {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: number;

  @Column({ type: 'bigint' })
  module_id: number;

  @Column({ type: 'bigint' })
  submodule_id: number;

  @Column({ type: 'varchar', length: 255 })
  attr_key: string;

  @Column({ type: 'text' })
  attr_value: string;

  @Column({
    type: 'enum',
    enum: SpecialPermissionAttributeEnum,
    enumName: 'special_permission_attribute_enum', // keep DB enum mapping
    nullable: true,
  })
  attr_type: SpecialPermissionAttributeEnum;

  @Column({ type: 'boolean', default: true })
  is_required: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @Column({ type: 'text', nullable: true })
  description: string;

  // 🔗 Relations
  @ManyToOne(() => Module, (module) => module.id, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'module_id' })
  module: Module;

  @ManyToOne(() => SubModule, (submodule) => submodule.id, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submodule_id' })
  submodule: SubModule;
}