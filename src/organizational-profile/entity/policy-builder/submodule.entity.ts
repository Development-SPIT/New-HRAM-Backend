// apps/auth-service/src/modules/policy/entities/submodule.entity.ts
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
} from 'typeorm';
import { Module } from './module.entity';
import { Action } from './action.entity';

@Entity({ name: 'submodules' })
export class SubModule {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'submodule_name', length: 100 })
  name: string;

  @Column({ name: 'submodule_code', length: 50, unique: true })
  code: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @ManyToOne(() => Module, (module) => module.submodules, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'module_id' })
  module: Module;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp', default: () => 'NOW()' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', default: () => 'NOW()' })
  updatedAt: Date;
}
