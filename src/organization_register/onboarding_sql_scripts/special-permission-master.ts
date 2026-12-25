import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class SpecialPermissionsScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createSpecialPermissionsMaster(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.special_permissions_master (
        id BIGSERIAL PRIMARY KEY,
        module_id BIGINT NOT NULL,
        submodule_id BIGINT NOT NULL,
        attr_key VARCHAR(255) NOT NULL,
        attr_value TEXT NOT NULL,
        attr_type ${schemaName}.special_permission_attribute_enum,
        is_required BOOLEAN NOT NULL DEFAULT true,
        description TEXT,
        created_at TIMESTAMP DEFAULT now(),
        updated_at TIMESTAMP DEFAULT now(),

        CONSTRAINT uq_spm UNIQUE (module_id, submodule_id, attr_key),

        CONSTRAINT fk_spm_module FOREIGN KEY (module_id)
          REFERENCES ${schemaName}.modules (id)
          ON DELETE CASCADE,

        CONSTRAINT fk_spm_submodule FOREIGN KEY (submodule_id)
          REFERENCES ${schemaName}.submodules (id)
          ON DELETE CASCADE
      );
    `);
  }

 async insertDefaultSpecialPermissions(schemaName: string): Promise<void> {
  await this.dataSource.query(`
    INSERT INTO ${schemaName}.special_permissions_master
      (module_id, submodule_id, attr_key, attr_value, attr_type, is_required, description)
    SELECT m.id, sm.id, v.attr_key, v.attr_value, v.attr_type::${schemaName}.special_permission_attribute_enum, v.is_required, v.description
      FROM (VALUES
      ('ORG_SETTING', 'ORG_USER', 'reset_password', 'Reset Password', 'exact', true, 'Ability to reset user passwords'),
      ('ORG_SETTING', 'ORG_USER', 'change_password', 'Change Password', 'exact', true, 'Ability to change user passwords'),
      ('ORG_SETTING', 'ORG_USER', 'logout_all_session', 'Logout of All Sessions', 'exact', true, 'Ability to logout all active sessions for a user')
      ) AS v(module_code, submodule_code, attr_key, attr_value, attr_type, is_required, description)
      JOIN ${schemaName}.modules m ON m.module_code = v.module_code
      JOIN ${schemaName}.submodules sm ON sm.submodule_code = v.submodule_code
    ON CONFLICT (module_id, submodule_id, attr_key) DO NOTHING
  `);
}
}
