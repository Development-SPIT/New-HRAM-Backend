import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class BranchesScript {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) { }

  async createBranchesTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
                CREATE TABLE IF NOT EXISTS ${schemaName}.branches
                (
                    branch_id SERIAL PRIMARY KEY,
                    branch_name character varying(255) COLLATE pg_catalog."default" NOT NULL,
                    gst_no character varying(20) COLLATE pg_catalog."default",
                    branch_street character varying(500) COLLATE pg_catalog."default",
                    city_id integer,
                    country_id integer,
                    primary_user_id integer,
                    city character varying(100) COLLATE pg_catalog."default",
                    pincode integer,
                    state character varying(100) COLLATE pg_catalog."default",
                    country character varying(100) COLLATE pg_catalog."default",
                    contact_number character varying(10) COLLATE pg_catalog."default",
                    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
                    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
                    branch_landmark text COLLATE pg_catalog."default",
                    alternative_contact_number character varying(10) COLLATE pg_catalog."default",
                    branch_email text COLLATE pg_catalog."default",
                    created_by integer,
                    established_date date,
                    is_active smallint DEFAULT 1,
                    is_deleted smallint DEFAULT 0,
                    branch_code text COLLATE pg_catalog."default",
                    occupancy_type_code character varying(50) COLLATE pg_catalog."default"
                );

                CREATE UNIQUE INDEX IF NOT EXISTS uq_active_head_office
                ON ${schemaName}.branches (occupancy_type_code)
                WHERE occupancy_type_code = 'head_office' AND is_active = 1 AND is_deleted = 0;
    `);
  }
}
