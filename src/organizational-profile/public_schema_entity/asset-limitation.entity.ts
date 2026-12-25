import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity('asset_limitations', { schema: 'public' })
export class AssetLimitation {
  @PrimaryGeneratedColumn({ name: 'limitation_id' })
  limitationId: number;

  @Column({ name: 'org_id', type: 'int' })
  orgId: number;

  @Column({ name: 'plan_id', type: 'int' })
  planId: number;

  @Column({ name: 'feature_id', type: 'int' })
  featureId: number;

  @Column({ name: 'mapping_id', type: 'int', nullable: true })
  mappingId: number | null;

  @Column({ name: 'override_value', type: 'text', nullable: true })
  overrideValue: string | null;

  @Column({ name: 'default_value', type: 'text', nullable: true })
  defaultValue: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'is_deleted', type: 'boolean', default: false })
  isDeleted: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;

  @Column({ name: 'billing_org_id', type: 'int' })
  billingOrgId: number;

  @Column({ name: 'current_usage', type: 'varchar', length: 255, nullable: true })
  currentUsage: string;


}
