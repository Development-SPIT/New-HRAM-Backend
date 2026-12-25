import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class OrgStatsScript {
    
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
    ) { }
    
    
    async createOrgStatsTable(schemaName: string): Promise<void> {
        await this.dataSource.query(`
            CREATE TABLE IF NOT EXISTS ${schemaName}.org_stats
                (
                    id SERIAL PRIMARY KEY,
                    metric character varying(50) COLLATE pg_catalog."default",
                    value integer,
                    recorded_at timestamp without time zone DEFAULT now()
                   
                )
    `);
    }
}
