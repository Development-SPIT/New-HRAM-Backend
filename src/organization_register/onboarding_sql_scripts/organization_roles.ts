import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class OrganizationRolesScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createOrganizationRolesTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      
      CREATE TABLE IF NOT EXISTS ${schemaName}.organization_roles
          (
              role_id SERIAL PRIMARY KEY,
              role_name character varying(255) COLLATE pg_catalog."default" NOT NULL,
              created_by integer,
              created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
              updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
              is_active boolean DEFAULT true,
              is_deleted boolean DEFAULT false,
              is_compulsary boolean DEFAULT false,
              is_outside_organization boolean DEFAULT false,
              role_description text COLLATE pg_catalog."default",
              role_type ${schemaName}.role_type_enum DEFAULT 'system'::${schemaName}.role_type_enum
          )
    `);
  }

async insertOrganizationRolesTable(
  schemaName: string,
  roles: {
    role_id: number;
    role_name: string;
    role_description?: string;
  }[],
): Promise<void> {
  if (!roles.length) return;

  const values: (string | number | null)[] = [];
  const placeholders = roles
    .map((role, i) => {
      const base = i * 3;
      values.push(role.role_id, role.role_name, role.role_description ?? null);
      return `($${base + 1}, $${base + 2}, $${base + 3}, 'system')`;
    })
    .join(', ');

  await this.dataSource.query(
    `
    INSERT INTO ${schemaName}.organization_roles
      (role_id, role_name, role_description, role_type)
    VALUES ${placeholders}
    ON CONFLICT (role_id) DO NOTHING;
    `,
    values,
  );

  // Inserting explicit IDs doesn't advance the SERIAL sequence,
  // so sync it or the next auto-insert will collide with ID 1.
  await this.dataSource.query(
    `
    SELECT setval(
      pg_get_serial_sequence('${schemaName}.organization_roles', 'role_id'),
      COALESCE((SELECT MAX(role_id) FROM ${schemaName}.organization_roles), 1)
    );
    `,
  );
}

}
