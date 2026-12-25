import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn } from 'typeorm';
import { Module } from './module.entity';
import { SubModule } from './submodule.entity';
import { Action } from './action.entity';
 
@Entity('module_submodule_actions')
export class ModuleSubmoduleAction {
  @PrimaryGeneratedColumn()
  id: number;
 
  @Column()
  module_id: number;
 
  @Column({ nullable: true })
  submodule_id: number;
 
  @Column()
  action_id: number;
 
  @ManyToOne(() => Module, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'module_id' })
  module: Module;
 
  @ManyToOne(() => SubModule, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submodule_id' })
  submodule: SubModule;
 
  @ManyToOne(() => Action, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'action_id' })
  action: Action;
}