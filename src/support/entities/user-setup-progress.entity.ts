import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

@Entity("user_setup_progress")
export class UserSetupProgress {

  @PrimaryGeneratedColumn({ name: 'id', type: 'bigint' })
  id: number;

  @Column({ name: 'organization_id' })
  organizationId: number;

  @Column({ name: 'user_id' })
  userId: number;

  @Column({ name: 'task_id' })
  taskId: number;

  @Column({ name: 'status' })
  status: string;

}