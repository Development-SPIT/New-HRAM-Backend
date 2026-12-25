import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class ConstraintsScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) { }

  // Users, branches, departments and designations refer to each other, so these
  // foreign keys are added last, when all tables exist.

  // ======================================================
  // MAIN ENTRY
  // ======================================================
  async addAllConstraints(schemaName: string): Promise<void> {
    await this.createBranchesConstraints(schemaName);
    await this.createDepartmentsConstraints(schemaName);
    await this.createDesignationsConstraints(schemaName);
    await this.createUsersConstraints(schemaName);
  }

private async createBranchesConstraints(schemaName: string): Promise<void> {
    await this.dataSource.query(`

        ALTER TABLE ${schemaName}.branches
        ADD CONSTRAINT branches_user_id_fkey
        FOREIGN KEY (primary_user_id)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.branches
        ADD CONSTRAINT created_by
        FOREIGN KEY (created_by)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.branches
        ADD CONSTRAINT fk_user
        FOREIGN KEY (primary_user_id)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

    `);
}

private async createDepartmentsConstraints(schemaName: string): Promise<void> {
    await this.dataSource.query(`

        ALTER TABLE ${schemaName}.departments
        ADD CONSTRAINT created_by_id
        FOREIGN KEY (created_by_id)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.departments
        ADD CONSTRAINT department_head_id
        FOREIGN KEY (department_head_id)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

    `);
}

private async createDesignationsConstraints(schemaName: string): Promise<void> {
    await this.dataSource.query(`

        ALTER TABLE ${schemaName}.designations
        ADD CONSTRAINT created_by_id
        FOREIGN KEY (created_by_id)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.designations
        ADD CONSTRAINT parent_department
        FOREIGN KEY (parent_department)
        REFERENCES ${schemaName}.departments (department_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

    `);
}

 private async createUsersConstraints(schemaName: string): Promise<void> {
    await this.dataSource.query(`

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT branch_id
        FOREIGN KEY (branch_id)
        REFERENCES ${schemaName}.branches (branch_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION
        NOT VALID;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT created_by
        FOREIGN KEY (created_by)
        REFERENCES ${schemaName}.users (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION
        NOT VALID;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT department_id
        FOREIGN KEY (department_id)
        REFERENCES ${schemaName}.departments (department_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT designation_id
        FOREIGN KEY (designation_id)
        REFERENCES ${schemaName}.designations (designation_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION
        NOT VALID;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT role_id
        FOREIGN KEY (role_id)
        REFERENCES ${schemaName}.organization_roles (role_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT users_organization_id_fkey
        FOREIGN KEY (organization_id)
        REFERENCES public.register_organization (organization_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

        ALTER TABLE ${schemaName}.users
        ADD CONSTRAINT users_register_user_login_id_fkey
        FOREIGN KEY (register_user_login_id)
        REFERENCES public.register_user_login (user_id)
        ON UPDATE NO ACTION
        ON DELETE NO ACTION;

    `);
}
}
