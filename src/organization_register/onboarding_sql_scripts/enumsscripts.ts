import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class EnumScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) { }

  // 🔹 Core reusable method
  private async createEnumType(
    schemaName: string,
    enumName: string,
    values: string[],
  ): Promise<void> {
    const formattedValues = values.map(v => `'${v}'`).join(', ');

    await this.dataSource.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typname = '${enumName}'
          AND n.nspname = '${schemaName}'
        ) THEN
          CREATE TYPE ${schemaName}.${enumName} AS ENUM (${formattedValues});
        ELSE
          ${values.map((v) => `ALTER TYPE ${schemaName}.${enumName} ADD VALUE IF NOT EXISTS '${v}';`).join('\n          ')}
        END IF;
      END
      $$;
    `);
  }

  // 🔥 Create ALL enums here
  async createAllEnums(schemaName: string): Promise<void> {

    const enums = [
      {
        name: 'role_type_enum',
        values: ['system', 'custom'],
      },
      {
        name: 'special_permission_attribute_enum',
        values: ['exact', 'range', 'dateRange', 'array'],
      },
      {
        name: 'setup_task_status',
        values: ['PENDING', 'COMPLETED', 'AUTO_COMPLETED'],
      },
    ];

    for (const enumDef of enums) {
      await this.createEnumType(schemaName, enumDef.name, enumDef.values);
    }
  }
}
