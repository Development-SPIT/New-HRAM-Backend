import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class ActionsScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createActionTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.actions (
        id SERIAL PRIMARY KEY,
        action_name VARCHAR(50) NOT NULL,
        action_code VARCHAR(50) NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT now(),
        updated_at TIMESTAMP DEFAULT now(),
        CONSTRAINT actions_action_code_key UNIQUE (action_code)
      );
    `);
  }

  async insertDefaultActions(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      INSERT INTO ${schemaName}.actions (id, action_name, action_code, description)
      VALUES
        (1, 'Add', 'ADD', 'Create or add new records'),
        (2, 'View', 'VIEW', 'View or read records'),
        (3, 'Edit', 'EDIT', 'Modify existing records'),
        (4, 'Delete', 'DELETE', 'Remove records'),
        (5, 'Import', 'IMPORT', 'Import data into the system'),
        (6, 'Export', 'EXPORT', 'Export data from the system'),
        (8, 'Enable / Disable', 'TOGGLE', 'enable / disable')
      ON CONFLICT (action_code) DO NOTHING
    `);

    // Explicit ids keep the same numbers as in Asset (7 and 9 are asset
    // actions). They do not move the sequence, so sync it.
    await this.dataSource.query(`
      SELECT setval(
        pg_get_serial_sequence('${schemaName}.actions','id'),
        (SELECT MAX(id) FROM ${schemaName}.actions)
      );
    `);
  }
}
