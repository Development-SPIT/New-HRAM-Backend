import {
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class OrganizationSetupProgressScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createOrganizationSetupProgressTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.organization_setup_progress
      (
          id BIGINT NOT NULL GENERATED ALWAYS AS IDENTITY
          (
              INCREMENT 1
              START 1
              MINVALUE 1
              MAXVALUE 9223372036854775807
              CACHE 1
          ),
          organization_id BIGINT NOT NULL,
          task_id BIGINT NOT NULL,
          status ${schemaName}.setup_task_status DEFAULT 'PENDING'::${schemaName}.setup_task_status,
          completed_by BIGINT,
          completed_at TIMESTAMP WITHOUT TIME ZONE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now(),
          CONSTRAINT organization_setup_progress_pkey PRIMARY KEY (id),
          CONSTRAINT organization_setup_progress_organization_id_task_id_key UNIQUE (organization_id, task_id)
      );

      CREATE INDEX IF NOT EXISTS idx_org_progress_org
      ON ${schemaName}.organization_setup_progress USING btree
      (organization_id ASC NULLS LAST);

      CREATE INDEX IF NOT EXISTS idx_org_setup_progress_org
      ON ${schemaName}.organization_setup_progress USING btree
      (organization_id ASC NULLS LAST);

      CREATE INDEX IF NOT EXISTS idx_org_setup_progress_task
      ON ${schemaName}.organization_setup_progress USING btree
      (task_id ASC NULLS LAST);
    `);
  }
}
