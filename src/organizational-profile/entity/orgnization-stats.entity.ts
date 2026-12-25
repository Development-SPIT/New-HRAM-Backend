import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';


@Entity('org_stats')
export class OrgStat {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'varchar', length: 50 })
    metric: string; // e.g. "total_branches", "total_users"

    @Column({ type: 'int' })
    value: number; // e.g. 10, 15, etc.

    @CreateDateColumn({ name: 'recorded_at', type: 'timestamp', default: () => 'now()' })
    recorded_at: Date;
}