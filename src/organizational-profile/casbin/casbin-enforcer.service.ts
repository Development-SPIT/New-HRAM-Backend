import { join } from 'path';
import { Injectable } from '@nestjs/common';
import { Enforcer, newEnforcer } from 'casbin';
import TypeORMAdapter from 'typeorm-adapter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Domain } from '../entity/policy-builder/domain.entity';
import { PolicyAttribute } from '../entity/policy-builder/policy-attribute.entity';
import { CasbinRule } from '../entity/policy-builder/casbin-rule.entity';
import { Action } from '../entity/policy-builder/action.entity';
import { Module } from '../entity/policy-builder/module.entity';
import { SubModule } from '../entity/policy-builder/submodule.entity';

import { config } from 'dotenv';

config();

interface PolicyAttr {
  key: string;
  value: any;
  type: 'array' | 'range' | 'dateRange' | 'exact';
  is_required?: boolean;
}

@Injectable()
export class CasbinEnforcerService {

  constructor(
    @InjectRepository(Module) private readonly moduleRepo: Repository<Module>,
    @InjectRepository(SubModule) private readonly subModuleRepo: Repository<SubModule>,
    @InjectRepository(Action) private readonly actionRepo: Repository<Action>,
    @InjectRepository(Domain) private readonly domainRepo: Repository<Domain>,
    @InjectRepository(PolicyAttribute) private readonly policyAttrRepo: Repository<PolicyAttribute>,
    @InjectRepository(CasbinRule) private readonly casbinRuleRepo: Repository<CasbinRule>,
  ) {}

  /** Cache enforcers per tenant */
  private enforcerMap = new Map<string, Enforcer>();


  /** 🔹 Dynamic ABAC matcher */
  dynamicAbacMatch = async (
    requestAttrs: Record<string, any> = {},
    policyAttrs: PolicyAttr[] = []
  ): Promise<boolean> => {

    for (const attr of policyAttrs) {

      const { key, value, type } = attr;
      const reqVal = requestAttrs[key];

      if (attr.is_required && (reqVal === undefined || reqVal === null || reqVal === ''))
        return false;

      if (!attr.is_required && reqVal === undefined)
        continue;

      switch (type) {

        case 'array':

          if (Array.isArray(reqVal)) {
            if (!reqVal.every(v => value.includes(v))) return false;
          } else {
            if (!value.includes(reqVal)) return false;
          }

          break;

        case 'range':

          if (typeof reqVal === 'object' && reqVal.min !== undefined && reqVal.max !== undefined) {

            if (reqVal.min < value.min || reqVal.max > value.max)
              return false;

          } else if (typeof reqVal === 'number') {

            if (reqVal < value.min || reqVal > value.max)
              return false;

          } else {
            return false;
          }

          break;

        case 'dateRange':

          if (typeof reqVal === 'object' && reqVal.start && reqVal.end) {

            const reqStart = new Date(reqVal.start);
            const reqEnd = new Date(reqVal.end);

            if (reqStart < new Date(value.start) || reqEnd > new Date(value.end))
              return false;

          } else if (typeof reqVal === 'string') {

            const date = new Date(reqVal);

            if (date < new Date(value.start) || date > new Date(value.end))
              return false;

          } else {
            return false;
          }

          break;

        case 'exact':
        default:

          if (reqVal !== value)
            return false;

      }
    }

    return true;
  };


  /** 🔹 Get or Create Enforcer for Tenant */
  private async getEnforcer(tenantSchema: string): Promise<Enforcer> {

    if (this.enforcerMap.has(tenantSchema)) {
      return this.enforcerMap.get(tenantSchema);
    }

    const adapter = await TypeORMAdapter.newAdapter({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT) || 5432,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      schema: tenantSchema
    });

    const enforcer = await newEnforcer(
      join(__dirname, 'model.conf'),
      adapter
    );

    await enforcer.loadPolicy();

    enforcer.addFunction(
      'abacMatch',
      this.dynamicAbacMatch.bind(this)
    );

    this.enforcerMap.set(tenantSchema, enforcer);

    return enforcer;
  }


  /**
   * 🔹 Enforce Policy
   */
  // async enforce(
  //   tenantSchema: string,
  //   sub: string,
  //   obj: string,
  //   act: string,
  //   dom?: string,
  //   v4?: string,
  //   v5?: string,
  //   requestAttrs?: Record<string, any>
  // ) {

  //   const enforcer = await this.getEnforcer(tenantSchema);

  //   const policies = await enforcer.getFilteredPolicy(
  //     0,
  //     sub,
  //     obj,
  //     act,
  //     dom ?? '*',
  //     v4 ?? '*',
  //     v5 ?? '*'
  //   );

  //   const matchedPolicies = [];
  //   let allowed = false;

  //   for (const p of policies) {

  //     const policyRow = await this.casbinRuleRepo.findOne({
  //       where: {
  //         v0: p[0],
  //         v1: p[1],
  //         v2: p[2],
  //         v3: p[3],
  //         v4: p[4],
  //         v5: p[5]
  //       }
  //     });

  //     if (!policyRow) continue;

  //     const policyAttrsRows = await this.policyAttrRepo.find({
  //       where: { policy: { id: policyRow.id } }
  //     });

  //     const policyAttrs: PolicyAttr[] = policyAttrsRows.map(attr => {

  //       let value: any;

  //       try {
  //         value = JSON.parse(attr.attr_value);
  //       } catch {
  //         value = attr.attr_value;
  //       }

  //       return {
  //         key: attr.attr_key,
  //         value,
  //         type: (attr.attr_type as PolicyAttr['type']) ?? 'exact',
  //         is_required: !!attr.is_required
  //       };

  //     });

  //     const match = await this.dynamicAbacMatch(
  //       requestAttrs ?? {},
  //       policyAttrs
  //     );

  //     if (match) {

  //       allowed = true;

  //       matchedPolicies.push({
  //         sub: p[0],
  //         obj: p[1],
  //         act: p[2],
  //         dom: p[3],
  //         v4: p[4],
  //         v5: p[5],
  //         policyId: policyRow.id
  //       });

  //     }
  //   }

  //   return {
  //     allowed,
  //     policies: matchedPolicies
  //   };
  // }


  /** 🔹 Add Policy */
  async addPolicy(
    tenantSchema: string,
    sub: string,
    obj: string,
    act: string,
    dom?: string,
    v4?: string,
    v5?: string
  ) {

    const enforcer = await this.getEnforcer(tenantSchema);

    return enforcer.addPolicy(
      sub,
      obj,
      act,
      dom ?? '*',
      v4 ?? '*',
      v5 ?? '*'
    );
  }


  /** 🔹 Remove Policy */
  async removePolicy(
    tenantSchema: string,
    sub: string,
    obj: string,
    act: string,
    dom?: string,
    v4?: string,
    v5?: string
  ) {

    const enforcer = await this.getEnforcer(tenantSchema);

    return enforcer.removePolicy(
      sub,
      obj,
      act,
      dom ?? '*',
      v4 ?? '*',
      v5 ?? '*'
    );
  }


  /** 🔹 Get Policies */
  async getPolicies(tenantSchema: string) {

    const enforcer = await this.getEnforcer(tenantSchema);

    return enforcer.getPolicy();
  }

}