import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany } from 'typeorm';
import { SubModule } from './submodule.entity';
import { CasbinRule } from './casbin-rule.entity';

@Entity({ name: 'modules' })
export class Module {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'module_name', length: 100 })
  name: string;

  @Column({ name: 'module_code', length: 50, unique: true })
  code: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp', default: () => 'NOW()' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', default: () => 'NOW()' })
  updatedAt: Date;

  @OneToMany(() => SubModule, (submodule) => submodule.module, { cascade: true })
  submodules: SubModule[];

  @OneToMany(() => CasbinRule, (rule) => rule.module)
  casbinRules: CasbinRule[];
}