import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class CasbinRuleScript {
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
    ) { }

   async createCasbinRuleTable(schemaName: string): Promise<void> {
  await this.dataSource.query(`
    CREATE TABLE IF NOT EXISTS ${schemaName}.casbin_rule (
      id SERIAL PRIMARY KEY,
      ptype VARCHAR(255) NOT NULL,
      v0 VARCHAR(255),
      v1 VARCHAR(255),
      v2 VARCHAR(255),
      v3 VARCHAR(255),
      v4 VARCHAR(255),
      v5 VARCHAR(255),
      v6 VARCHAR(255),
      "isAllowed" BOOLEAN DEFAULT true
    );
  `);
}

 async insertCasbinRuleTable(
  schemaName: string,
  roles: { role_id: number; permission: any[] }[],
) {

  const actionMap = {
    ADD: 1,
    VIEW: 2,
    EDIT: 3,
    DELETE: 4,
    IMPORT: 5,
    EXPORT: 6,
    TOGGLE: 8,
   
  };

  const queries: any[] = [];

  for (const role of roles) {

    for (const perm of role.permission) {

      for (const actionKey in perm.actions) {

        const actionId = actionMap[actionKey];
        if (actionId === undefined) {
          throw new Error(
            `Unsupported Casbin permission action "${actionKey}" for module ${perm.module}, submodule ${perm.submodule}`,
          );
        }
        const allowed = perm.actions[actionKey];

        queries.push([
          'p',
          role.role_id.toString(),
          perm.module.toString(),
          actionId.toString(),
          '1', // domain
          'ROLE',
          perm.submodule.toString(),
          allowed
        ]);

      }
    }
  }

  for (const q of queries) {
    await this.dataSource.query(
      `INSERT INTO ${schemaName}.casbin_rule
      (ptype, v0, v1, v2, v3, v4, v5, "isAllowed")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      q
    );
  }
}
    
}
