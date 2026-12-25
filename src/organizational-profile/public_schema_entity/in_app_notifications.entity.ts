import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
  } from 'typeorm';
 
  @Entity({ name: 'in_app_notifications', schema: 'public' })
  export class InAppNotifications {
    @PrimaryGeneratedColumn({ name: 'notification_id' })
    notification_id: number;
 
    @Column({ type: 'varchar', length: 20, nullable: true })
    recipient_type: string;
 
    @Column({ type: 'varchar', length: 50, nullable: true })
    recipient_id: string;
 
    @Column({ type: 'int', nullable: true })
    event_id: number;
 
    @Column({ type: 'int', nullable: true })
    template_version_id: number;
 
    @Column({ type: 'varchar', length: 255, nullable: true })
    title: string;
 
    @Column({ type: 'text', nullable: true })
    message: string;
 
    @Column({ type: 'jsonb', nullable: true })
    data: any;
 
    @Column({ type: 'boolean', default: false })
    is_read: boolean;

    @Column({ type: 'int', nullable: true })
    organization_id: number;
 
    @CreateDateColumn({
      name: 'created_at',
      type: 'timestamp',
      default: () => 'CURRENT_TIMESTAMP',
    })
    created_at: Date;

    @Column({ type: 'varchar', nullable: true })
    redirect_key: string;

    @Column({ type: 'jsonb', nullable: true })
    redirect_params: Record<string, any> | string[];
    
    @Column({ name: 'is_deleted', type: 'boolean', default: false })
    is_deleted: boolean;
  }