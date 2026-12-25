import { encryptedColumn } from 'src/common/encryption_decryption/crypto-utils';
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity('sms_config')
export class SmsConfig {
  @PrimaryGeneratedColumn()
  sms_config_id: number;

  @Column()
  base_url: string;

  @Column({ type: 'text', transformer: encryptedColumn })
  api_key: string;

  @Column()
  sender_id: string;

  @Column({ default: 'TRANS' })
  sms_type: string;

  @Column({ default: true })
  is_active: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
