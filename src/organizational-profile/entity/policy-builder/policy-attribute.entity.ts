import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { CasbinRule } from './casbin-rule.entity';
import { SpecialPermissionsMaster } from './special-permission-master';

@Entity('policy_attributes')
export class PolicyAttribute {
  @PrimaryGeneratedColumn('increment')
  id: number;


 @Column()
  role_id: string;

   @Column()
  special_permission_master_id: string;

  
  @ManyToOne(() => SpecialPermissionsMaster, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'special_permission_master_id' })
  special_permission: SpecialPermissionsMaster;



  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
 
}
