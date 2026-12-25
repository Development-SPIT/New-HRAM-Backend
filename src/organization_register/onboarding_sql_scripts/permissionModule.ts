import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class PermissionModuleScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createPermissionModuleTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.modules (
        id SERIAL PRIMARY KEY,
        module_name VARCHAR(100) NOT NULL,
        module_code VARCHAR(50) NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT now(),
        updated_at TIMESTAMP DEFAULT now(),
        CONSTRAINT modules_module_code_key UNIQUE (module_code)
      );
    `);
  }

    async insertDefaultModules(schemaName: string): Promise<void> {
   await this.dataSource.query(`
  INSERT INTO ${schemaName}.modules (id, module_name, module_code, description)
  VALUES
    (5,'Organization Setting','ORG_SETTING','Permission settings for organization setting'),
    (11,'Help & Support','HELP_SUPPORT','Permission settings for help & support'),
    (12,'User Profile Setting','USER_PROFILE_SETTING','Permission settings for user profile setting')
  ON CONFLICT (module_code) DO NOTHING;
`);

    await this.dataSource.query(`
      SELECT setval(
        pg_get_serial_sequence('${schemaName}.modules','id'),
        (SELECT MAX(id) FROM ${schemaName}.modules)
      );
    `);
  }

}
