import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

@Injectable()
export class SupportTicketTablesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async createSupportTicketTable(schemaName: string): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS ${schemaName}.support_tickets
              (
                  ticket_id SERIAL PRIMARY KEY,
                  support_ticket_id character varying(30) COLLATE pg_catalog."default" NOT NULL,
                  attachments character varying(255) COLLATE pg_catalog."default",
                  user_id integer,
                  name character varying(255) COLLATE pg_catalog."default" NOT NULL,
                  email character varying(255) COLLATE pg_catalog."default" NOT NULL,
                  subject character varying(255) COLLATE pg_catalog."default" NOT NULL,
                  category character varying(100) COLLATE pg_catalog."default" NOT NULL,
                  priority character varying(50) COLLATE pg_catalog."default" NOT NULL,
                  description text COLLATE pg_catalog."default" NOT NULL,
                  status character varying(50) COLLATE pg_catalog."default" DEFAULT 'open'::character varying,
                  is_active smallint DEFAULT 1,
                  is_deleted smallint DEFAULT 0,
                  created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
                  updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
                  
                  CONSTRAINT support_tickets_support_ticket_id_key UNIQUE (support_ticket_id)
              )

    `);
  }
}
