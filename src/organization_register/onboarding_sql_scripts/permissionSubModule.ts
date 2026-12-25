import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class SubModuleScript {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async createSubModuleTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
    CREATE TABLE IF NOT EXISTS ${schemaName}.submodules (
      id SERIAL PRIMARY KEY,
      submodule_name VARCHAR(100) NOT NULL,
      submodule_code VARCHAR(50) NOT NULL UNIQUE,
      description TEXT,
      module_id INTEGER NOT NULL,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now(),
      CONSTRAINT fk_module FOREIGN KEY (module_id)
        REFERENCES ${schemaName}.modules (id)
        ON UPDATE CASCADE
        ON DELETE CASCADE
    )
  `);
  }

  async insertDefaultSubmodules(schemaName: string): Promise<void> {
    await this.dataSource.query(`
  INSERT INTO ${schemaName}.submodules 
  (id, submodule_name, submodule_code, description, module_id)
  VALUES
    -- module 5 (Organization Setting)
    (13,'Profile','ORG_PROFILE','Organization profile',5),
    (14,'Branch','ORG_BRANCH','Branch management',5),
    (15,'Designation','ORG_DESIGNATION','Designation management',5),
    (16,'Department','ORG_DEPARTMENT','Department management',5),
    (17,'Subscription','ORG_SUBSCRIPTION','Subscription settings',5),
    (19,'Roles & Permission','ORG_ROLE_PERMISSION','Roles and permissions',5),
    (20,'User','ORG_USER','User management',5),

    -- module 11 (Help & Support)
    (35,'Getting Started','HELP_GETTING_STARTED','Getting started',11),
    (36,'Resources','HELP_RESOURCES','Help resources',11),
    (39,'Send Message','HELP_SEND_MESSAGE','Send support message',11),
    (40,'Support Tickets','HELP_SUPPORT_TICKETS','Support tickets',11),

    -- module 12 (User Profile Setting)
    (41,'Self Password Reset','PROFILE_PASSWORD_RESET','Password reset',12),
    (42,'Profile','PROFILE','Profile',12),
    (43,'Theme','THEME','Theme Setting',12),
    (44,'Sidebar Preferences','SIDEBAR_PREF','Sidebar prefence',12)
  ON CONFLICT (submodule_code) DO NOTHING;
`);

    await this.dataSource.query(`
      SELECT setval(
        pg_get_serial_sequence('${schemaName}.submodules','id'),
        (SELECT MAX(id) FROM ${schemaName}.submodules)
      );
    `);
  }
}
