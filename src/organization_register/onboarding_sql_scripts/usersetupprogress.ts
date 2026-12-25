import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class UserSetupProgressScript {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createUserSetupProgressTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE SEQUENCE IF NOT EXISTS ${schemaName}.user_setup_progress_id_seq
        INCREMENT 1
        START 1
        MINVALUE 1
        MAXVALUE 9223372036854775807
        CACHE 1;

      CREATE TABLE IF NOT EXISTS ${schemaName}.user_setup_progress
      (
          id BIGINT NOT NULL DEFAULT nextval('${schemaName}.user_setup_progress_id_seq'::regclass),
          organization_id BIGINT NOT NULL,
          user_id BIGINT NOT NULL,
          task_id BIGINT NOT NULL,
          status ${schemaName}.setup_task_status DEFAULT 'PENDING'::${schemaName}.setup_task_status,
          completed_at TIMESTAMP WITHOUT TIME ZONE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now(),
          CONSTRAINT user_setup_progress_pkey PRIMARY KEY (id),
          CONSTRAINT uniq_user_task UNIQUE (user_id, task_id)
      );

      CREATE OR REPLACE TRIGGER trg_update_org_progress
      AFTER INSERT OR UPDATE
      ON ${schemaName}.user_setup_progress
      FOR EACH ROW
      WHEN (NEW.status = 'COMPLETED'::${schemaName}.setup_task_status)
      EXECUTE FUNCTION ${schemaName}.update_organization_progress();
    `);
  }
}
