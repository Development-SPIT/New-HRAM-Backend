import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class PolicyAttributesScript {
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
    ) { }

   
 async createPolicyAttributesTable(schemaName: string): Promise<void> {
  await this.dataSource.query(`
    CREATE TABLE IF NOT EXISTS ${schemaName}.policy_attributes (
      id BIGSERIAL PRIMARY KEY,

      special_permission_master_id BIGINT NOT NULL,
      role_id BIGINT NOT NULL,

      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now(),

      CONSTRAINT fk_pa_role
        FOREIGN KEY (role_id)
        REFERENCES ${schemaName}.organization_roles (role_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION,

      CONSTRAINT fk_pa_special_permission
        FOREIGN KEY (special_permission_master_id)
        REFERENCES ${schemaName}.special_permissions_master (id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION,

      CONSTRAINT uq_pa UNIQUE (role_id, special_permission_master_id)
    );
  `);
}
async insertDefaultPolicyAttributes(schemaName: string): Promise<void> {
  // Resolved by (module_code, submodule_code, attr_key) and role, not by serial ids.
  // Expected row count is checked so a missing key fails loudly.
  // change_password is not a default of Admin: the Super Admin gives it in Roles & Permissions.
  const EXPECTED_POLICY_ATTRIBUTES = 5;
  const insertedPolicy = await this.dataSource.query(`
    INSERT INTO ${schemaName}.policy_attributes
      (special_permission_master_id, role_id)
    SELECT spm.id, v.role_id
      FROM (VALUES
        ('ORG_SETTING', 'ORG_USER', 'reset_password', 1),
        ('ORG_SETTING', 'ORG_USER', 'change_password', 1),
        ('ORG_SETTING', 'ORG_USER', 'logout_all_session', 1),
        ('ORG_SETTING', 'ORG_USER', 'reset_password', 2),
        ('ORG_SETTING', 'ORG_USER', 'logout_all_session', 2)
      ) AS v(module_code, submodule_code, attr_key, role_id)
      JOIN ${schemaName}.modules m ON m.module_code = v.module_code
      JOIN ${schemaName}.submodules sm ON sm.submodule_code = v.submodule_code
      JOIN ${schemaName}.special_permissions_master spm
        ON spm.module_id = m.id AND spm.submodule_id = sm.id AND spm.attr_key = v.attr_key
    ON CONFLICT (role_id, special_permission_master_id) DO NOTHING
    RETURNING 1
  `);
  if (insertedPolicy.length !== EXPECTED_POLICY_ATTRIBUTES) {
    throw new Error(`policy_attributes: expected ${EXPECTED_POLICY_ATTRIBUTES} rows, inserted ${insertedPolicy.length}`);
  }
}
}
