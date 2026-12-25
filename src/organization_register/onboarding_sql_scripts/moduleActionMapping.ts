import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class ModuleSubmoduleActionsScript {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) { }

  async createModuleSubmoduleActionsTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.module_submodule_actions (
        id BIGSERIAL PRIMARY KEY,
        module_id BIGINT NOT NULL,
        submodule_id BIGINT,
        action_id BIGINT NOT NULL,
        created_at TIMESTAMP DEFAULT now(),
        updated_at TIMESTAMP DEFAULT now(),

        CONSTRAINT uq_msa UNIQUE (module_id, submodule_id, action_id),

        CONSTRAINT fk_msa_module FOREIGN KEY (module_id)
          REFERENCES ${schemaName}.modules (id)
          ON DELETE CASCADE,

        CONSTRAINT fk_msa_submodule FOREIGN KEY (submodule_id)
          REFERENCES ${schemaName}.submodules (id)
          ON DELETE CASCADE,

        CONSTRAINT fk_msa_action FOREIGN KEY (action_id)
          REFERENCES ${schemaName}.actions (id)
          ON DELETE CASCADE
      );
    `);

    // INDEXES
    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_module
      ON ${schemaName}.module_submodule_actions (module_id);
    `);

    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_submodule
      ON ${schemaName}.module_submodule_actions (submodule_id);
    `);

    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_action
      ON ${schemaName}.module_submodule_actions (action_id);
    `);

    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_full_lookup
      ON ${schemaName}.module_submodule_actions (module_id, submodule_id, action_id);
    `);

    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_module_submodule
      ON ${schemaName}.module_submodule_actions (module_id, submodule_id);
    `);

    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_msa_module_level
      ON ${schemaName}.module_submodule_actions (module_id, action_id)
      WHERE submodule_id IS NULL;
    `);
  }

  async insertModuleSubmoduleActions(schemaName: string): Promise<void> {
    // Resolved by stable codes (module_code, submodule_code), not numeric ids.
    // Expected row count is checked so a missing code fails loudly.
    const EXPECTED_MODULE_SUBMODULE_ACTIONS = 42;
    const inserted = await this.dataSource.query(`
  INSERT INTO ${schemaName}.module_submodule_actions
    (module_id, submodule_id, action_id)
  SELECT m.id, sm.id, v.action_id
    FROM (VALUES
    ('ORG_SETTING', 'ORG_PROFILE', 2), ('ORG_SETTING', 'ORG_PROFILE', 3),
    ('ORG_SETTING', 'ORG_BRANCH', 1), ('ORG_SETTING', 'ORG_BRANCH', 2), ('ORG_SETTING', 'ORG_BRANCH', 3), ('ORG_SETTING', 'ORG_BRANCH', 4), ('ORG_SETTING', 'ORG_BRANCH', 5), ('ORG_SETTING', 'ORG_BRANCH', 8), ('ORG_SETTING', 'ORG_BRANCH', 6),
    ('ORG_SETTING', 'ORG_DESIGNATION', 1), ('ORG_SETTING', 'ORG_DESIGNATION', 2), ('ORG_SETTING', 'ORG_DESIGNATION', 3), ('ORG_SETTING', 'ORG_DESIGNATION', 4), ('ORG_SETTING', 'ORG_DESIGNATION', 8),
    ('ORG_SETTING', 'ORG_DEPARTMENT', 1), ('ORG_SETTING', 'ORG_DEPARTMENT', 2), ('ORG_SETTING', 'ORG_DEPARTMENT', 3), ('ORG_SETTING', 'ORG_DEPARTMENT', 4), ('ORG_SETTING', 'ORG_DEPARTMENT', 8),
    ('ORG_SETTING', 'ORG_SUBSCRIPTION', 2),
    ('ORG_SETTING', 'ORG_ROLE_PERMISSION', 1), ('ORG_SETTING', 'ORG_ROLE_PERMISSION', 2), ('ORG_SETTING', 'ORG_ROLE_PERMISSION', 3), ('ORG_SETTING', 'ORG_ROLE_PERMISSION', 4),
    ('ORG_SETTING', 'ORG_USER', 1), ('ORG_SETTING', 'ORG_USER', 2), ('ORG_SETTING', 'ORG_USER', 3), ('ORG_SETTING', 'ORG_USER', 4), ('ORG_SETTING', 'ORG_USER', 5), ('ORG_SETTING', 'ORG_USER', 8), ('ORG_SETTING', 'ORG_USER', 6),
    ('HELP_SUPPORT', 'HELP_GETTING_STARTED', 2),
    ('HELP_SUPPORT', 'HELP_RESOURCES', 2),
    ('HELP_SUPPORT', 'HELP_SEND_MESSAGE', 1), ('HELP_SUPPORT', 'HELP_SEND_MESSAGE', 2),
    ('HELP_SUPPORT', 'HELP_SUPPORT_TICKETS', 1), ('HELP_SUPPORT', 'HELP_SUPPORT_TICKETS', 2),
    ('USER_PROFILE_SETTING', 'PROFILE_PASSWORD_RESET', 3),
    ('USER_PROFILE_SETTING', 'PROFILE', 2), ('USER_PROFILE_SETTING', 'PROFILE', 3),
    ('USER_PROFILE_SETTING', 'THEME', 3),
    ('USER_PROFILE_SETTING', 'SIDEBAR_PREF', 3)
    ) AS v(module_code, submodule_code, action_id)
    JOIN ${schemaName}.modules m ON m.module_code = v.module_code
    JOIN ${schemaName}.submodules sm ON sm.submodule_code = v.submodule_code
  RETURNING 1
    `);
    if (inserted.length !== EXPECTED_MODULE_SUBMODULE_ACTIONS) {
      throw new Error(`module_submodule_actions: expected ${EXPECTED_MODULE_SUBMODULE_ACTIONS} rows, inserted ${inserted.length}`);
    }
  }
}
