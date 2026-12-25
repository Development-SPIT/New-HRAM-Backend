import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

@Entity("organization_setup_progress")
export class OrganizationSetupProgress {

  @PrimaryGeneratedColumn({ name: 'id', type: 'bigint' })
  id: number;

  @Column({ name: 'organization_id' })
  organizationId: number;

  @Column({ name: 'task_id' })
  taskId: number;

  @Column({ name: 'status' })
  status: string;

  @Column({ name: 'completed_by', nullable: true })
  completedBy: number;

}