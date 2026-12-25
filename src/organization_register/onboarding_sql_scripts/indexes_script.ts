import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class GlobalIndexesScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) { }

  async createAllIndexes(schemaName: string): Promise<void> {
    await this.createIndexes(schemaName);
  }

  private async createIndexes(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      -- users
      CREATE INDEX IF NOT EXISTS idx_users_branch_active_deleted
        ON ${schemaName}.users (branch_id, is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_users_business_email
        ON ${schemaName}.users (users_business_email);
      CREATE INDEX IF NOT EXISTS idx_users_department_active_deleted
        ON ${schemaName}.users (department_id, is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_users_role_active_deleted
        ON ${schemaName}.users (role_id, is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_users_first_name_trgm
        ON ${schemaName}.users USING gin (first_name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_users_last_name_trgm
        ON ${schemaName}.users USING gin (last_name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_users_email_trgm
        ON ${schemaName}.users USING gin (users_business_email gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_users_phone_trgm
        ON ${schemaName}.users USING gin (phone_number gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_users_empid_trgm
        ON ${schemaName}.users USING gin (emp_id gin_trgm_ops);

      -- branches
      CREATE INDEX IF NOT EXISTS idx_branches_active_deleted
        ON ${schemaName}.branches (is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_branches_primary_user
        ON ${schemaName}.branches (primary_user_id);
      CREATE INDEX IF NOT EXISTS idx_branch_name_trgm
        ON ${schemaName}.branches USING gin (branch_name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_branches_active
        ON ${schemaName}.branches (branch_id, is_active, is_deleted);

      -- departments
      CREATE INDEX IF NOT EXISTS idx_departments_active_deleted
        ON ${schemaName}.departments (is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_departments_head
        ON ${schemaName}.departments (department_head_id);

      -- designations
      CREATE INDEX IF NOT EXISTS idx_designations_department_active_deleted
        ON ${schemaName}.designations (parent_department, is_active, is_deleted);

      -- casbin_rule
      CREATE INDEX IF NOT EXISTS idx_casbin_ptype_v0_v1
        ON ${schemaName}.casbin_rule (ptype, v0, v1);
      CREATE INDEX IF NOT EXISTS idx_casbin_v0_v1_v2
        ON ${schemaName}.casbin_rule (v0, v1, v2);

      -- organization_roles
      CREATE INDEX IF NOT EXISTS idx_org_roles_active_deleted
        ON ${schemaName}.organization_roles (is_active, is_deleted);
      CREATE INDEX IF NOT EXISTS idx_org_roles_role_type
        ON ${schemaName}.organization_roles (role_type);

      -- support_tickets
      CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
        ON ${schemaName}.support_tickets (status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_user_status_deleted
        ON ${schemaName}.support_tickets (user_id, status, is_deleted);
    `);
  }
}
