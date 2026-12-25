import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class DomainsScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createDomainTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.domains (
        id SERIAL PRIMARY KEY,
        domain_name VARCHAR(50) NOT NULL,
        domain_code VARCHAR(50) NOT NULL UNIQUE,
        description TEXT,
        created_at TIMESTAMP DEFAULT now(),
        updated_at TIMESTAMP DEFAULT now()
      )
    `);
  }

  async insertDomainDefaults(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      INSERT INTO ${schemaName}.domains (domain_name, domain_code)
      VALUES
        ('Organization', '1'),
        ('Product Owner', '2')
      ON CONFLICT (domain_code) DO NOTHING
    `);
  }
}
