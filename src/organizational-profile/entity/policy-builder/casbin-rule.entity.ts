import { Entity, PrimaryGeneratedColumn, Column, OneToMany, ManyToOne, JoinColumn } from 'typeorm';
import { SubModule } from './submodule.entity';
import { Action } from './action.entity';
import { PolicyAttribute } from './policy-attribute.entity';
import { Module as ModuleEntity } from './module.entity';

@Entity({ name: 'casbin_rule' })
export class CasbinRule {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  ptype: string;

  @Column()
  v0: string; // role

  @Column()
  v1: string; // module code

  @Column()
  v2: string; // action code

  @Column({ nullable: true })
  v3: string; // domain code

  @Column({ nullable: true })
  v4: string;

  @Column({ nullable: true })
  v5: string; // submodule code


  @ManyToOne(() => ModuleEntity, module => module.casbinRules)
  @JoinColumn({ name: 'v1', referencedColumnName: 'id' })
  module: ModuleEntity;

  @ManyToOne(() => SubModule, { eager: true })
  @JoinColumn({ name: 'v5', referencedColumnName: 'code' })
  submodule: SubModule;

  @ManyToOne(() => Action, { eager: true })
  @JoinColumn({ name: 'v2', referencedColumnName: 'code' })
  action: Action;


  @Column({ default: true }) // or false depending on your logic
  isAllowed: boolean;

  
}

