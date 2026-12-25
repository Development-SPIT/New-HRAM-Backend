import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class UpdateOrganizationProgressFunctionScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createUpdateOrganizationProgressFunction(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE OR REPLACE FUNCTION ${schemaName}.update_organization_progress()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $BODY$
      BEGIN
        INSERT INTO ${schemaName}.organization_setup_progress (
          organization_id,
          task_id,
          status,
          completed_by,
          completed_at
        )
        VALUES (
          NEW.organization_id,
          NEW.task_id,
          'COMPLETED',
          NEW.user_id,
          NOW()
        )
        ON CONFLICT (organization_id, task_id)
        DO UPDATE
        SET
          status = 'COMPLETED',
          completed_by = NEW.user_id,
          completed_at = NOW();

        RETURN NEW;
      END;
      $BODY$;
    `);
  }
}
