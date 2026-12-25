import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('pincode_mapping', { schema: 'public' })
export class Pincodes {
    
    @PrimaryGeneratedColumn()
    id: number;

    @Column()
    pincode: string;

    @Column()
    city: string;

    @Column()
    state: string;
}