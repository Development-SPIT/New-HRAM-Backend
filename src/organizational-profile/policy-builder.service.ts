import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { RedisService } from 'src/common/redis/redis.service';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { CasbinEnforcerService } from './casbin/casbin-enforcer.service';
import { GetRolesByPermissionDto } from './dto/casbin/get-roles-by-permission.dto';
import { UpsertMultiplePoliciesNestedDto } from './dto/casbin/update-role-policy.dto';
import { Action } from './entity/policy-builder/action.entity';
import { CasbinRule } from './entity/policy-builder/casbin-rule.entity';
import { Domain } from './entity/policy-builder/domain.entity';
import { ModuleSubmoduleAction } from './entity/policy-builder/module-submodule-action.entity';
import { Module } from './entity/policy-builder/module.entity';
import { PolicyAttribute } from './entity/policy-builder/policy-attribute.entity';
import { SpecialPermissionsMaster } from './entity/policy-builder/special-permission-master';
import { SubModule } from './entity/policy-builder/submodule.entity';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';


@Injectable()
export class PolicyBuilderService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,   // ✅ ADD THIS

    private readonly casbin: CasbinEnforcerService,

    @InjectRepository(Module)
    private readonly moduleRepo: Repository<Module>,

    @InjectRepository(SubModule)
    private readonly subModuleRepo: Repository<SubModule>,

    @InjectRepository(Action)
    private readonly actionRepo: Repository<Action>,

    @InjectRepository(Domain)
    private readonly domainRepo: Repository<Domain>,

    @InjectRepository(CasbinRule)
    private readonly casbinRuleRepo: Repository<CasbinRule>,

    @InjectRepository(SpecialPermissionsMaster)
    private readonly specialPermissionsRepo: Repository<SpecialPermissionsMaster>,


    @InjectRepository(PolicyAttribute)
    private readonly policyAttrRepo: Repository<PolicyAttribute>,


    @InjectRepository(Roles)
    private readonly rolesRepo: Repository<Roles>,

    @InjectRepository(ModuleSubmoduleAction) private readonly msaRepo: Repository<ModuleSubmoduleAction>,

  ) { }
 



  async getPoliciesByRole(role: string, organizationSchema?: string) {
    try {


      // REDIS IMPLEMENT 
      // ======================
      // Redis Cache Key
      // ======================

      const cacheKey = organizationSchema
        ? `orgnizationprofile-policiesrole:${organizationSchema}:${role}`
        : `orgnizationprofile-policiesrole:${role}`;

      // ======================
      // Check Redis Cache
      // ======================
      const cached = await this.redisService.get(cacheKey);

      // const cached =null


      if (cached) {
        if (cached != null) {
          return cached;
        }
        // return cached
      }

      /** ✅ ROLE DATA (added only) */
      const roleData = await this.rolesRepo.findOne({
        where: { role_id: Number(role) },
      });

      if (!roleData) {
        throw new NotFoundException(`Role ${role} not found`);
      }

      const modules = await this.moduleRepo.find({ relations: ['submodules'] });

      const mappedActions = await this.msaRepo.find({
        relations: ['action'],
      });

      const policies = await this.casbinRuleRepo.find({
        where: { v0: role },
      });

      const specialPermissions = await this.specialPermissionsRepo.find();

      /** ✅ FETCH SELECTED ATTRS */
      const selectedAttrs = await this.policyAttrRepo.find({
        where: { role_id: role },
        relations: ['special_permission'],
      });

      /** ✅ MAP SELECTED ATTRS */
      const selectedAttrMap = selectedAttrs.reduce((acc, pa) => {
        if (!pa.special_permission) return acc;

        const key = `${pa.special_permission.module_id}_${pa.special_permission.submodule_id}`;

        if (!acc[key]) acc[key] = new Set<string>();

        acc[key].add(pa.special_permission.attr_key);

        return acc;
      }, {} as Record<string, Set<string>>);

      /** ✅ MASTER ATTRS */
      const attrsMap = specialPermissions.reduce((acc, attr) => {
        const key = `${attr.module_id}_${attr.submodule_id}`;

        if (!acc[key]) acc[key] = [];

        acc[key].push({
          key: attr.attr_key,
          value: attr.attr_value,
          type: attr.attr_type,
          isRequired: attr.is_required,
          description: attr.description,
        });

        return acc;
      }, {} as Record<string, any[]>);

      /** ✅ SAME OLD RETURN (unchanged) */
      const modulePermissions = modules.map(m => ({
        id: m.id,
        name: m.name,
        submodules: m.submodules.map(sm => {

          const actionsForSubmodule = mappedActions.filter(
            ma =>
              ma.module_id === m.id &&
              (ma.submodule_id === sm.id || ma.submodule_id === null)
          );

          const attrKey = `${m.id}_${sm.id}`;
          const submoduleAttrs = attrsMap[attrKey] || [];

          const finalAttrs = submoduleAttrs.map(attr => ({
            ...attr,
            isSelected: selectedAttrMap[attrKey]?.has(attr.key) || false,
          }));

          return {
            id: sm.id,
            name: sm.name,
            attrs: finalAttrs,

            actions: actionsForSubmodule.map(ma => {
              const act = ma.action;

              const matchedPolicies = policies.filter(
                p =>
                  p.v0 === role &&
                  Number(p.v1) === m.id &&
                  Number(p.v2) === act.id &&
                  (p.v5 === null || Number(p.v5) === sm.id)
              );

              const policy =
                matchedPolicies.find(p => Number(p.v5) === sm.id) ||
                matchedPolicies.find(p => p.v5 === null);

              return {
                id: act.id,
                code: act.code,
                isAllowed: policy ? policy.isAllowed : false,
              };
            }),
          };
        }),
      }));

      /** ✅ RETURN SAME + roleData separately */
      const response = {
        role: {
          id: roleData?.role_id,
          name: roleData?.role_name,
          description: roleData?.role_description,
          isExternal: roleData?.is_outside_organization,
          is2FA: roleData?.is_compulsary,
          type: roleData?.role_type,
        },
        modules: modulePermissions,
      };

      // ======================
      // Save To Redis
      // ======================
      await this.redisService.set(
        cacheKey,
        response,
        organizationSchema ? 60 : 300,
      );

      return response;

    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Handle or throw error as needed
      throw new Error(`Failed to get policies for role ${role}: ${safeErrorMessage(error)}`);
    }
  }




  async upsertMultiplePoliciesNested(dto: UpsertMultiplePoliciesNestedDto) {

    const results = [];
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {


      /** ================= POLICIES ================= */

      for (const module of dto.modules) {

        for (const submodule of module.submodules) {

          for (const action of submodule.actions) {

            try {

              const existingPolicy = await queryRunner.manager.findOne(CasbinRule, {
                where: {
                  v0: dto.roleId.toString(),
                  v1: module.id.toString(),
                  v2: action.id.toString(),
                  v3: '1',
                  v4: 'ROLE',
                  v5: submodule.id.toString(),
                },
              });

              /** UPDATE */
              if (existingPolicy) {

                await queryRunner.manager.update(
                  CasbinRule,
                  existingPolicy.id,
                  { isAllowed: action.isAllowed }
                );

                results.push({
                  policyId: existingPolicy.id,
                  roleId: dto.roleId,
                  moduleId: module.id,
                  subModuleId: submodule.id,
                  actionId: action.id,
                  isAllowed: action.isAllowed,
                  message: 'Policy updated',
                });

              }

              /** CREATE */
              else {

                const newPolicy = queryRunner.manager.create(CasbinRule, {
                  ptype: 'p',
                  v0: dto.roleId.toString(),
                  v1: module.id.toString(),
                  v2: action.id.toString(),
                  v3: '1',
                  v4: 'ROLE',
                  v5: submodule.id.toString(),
                  isAllowed: action.isAllowed,
                });

                const savedPolicy = await queryRunner.manager.save(newPolicy);

                results.push({
                  policyId: savedPolicy.id,
                  roleId: dto.roleId,
                  moduleId: module.id,
                  subModuleId: submodule.id,
                  actionId: action.id,
                  isAllowed: action.isAllowed,
                  message: 'Policy created',
                });

              }

            } catch (actionError) {
              console.error("❌ Error processing action:", action.id, actionError);
              throw actionError; // ✅ FIX
            }

          }
        }
      }

      /** ================= ATTRIBUTES ================= */


      await queryRunner.manager.delete(PolicyAttribute, {
        role_id: dto.roleId.toString(),
      });

      if (dto.attrs?.length) {


        for (const attr of dto.attrs) {

          try {

            const policy = await queryRunner.manager.findOne(CasbinRule, {
              where: {
                v0: dto.roleId.toString(),
                v1: attr.moduleId.toString(),
                v5: attr.submoduleId.toString(),
              },
            });

            if (!policy) {
              console.warn("⚠️ Policy not found for attr:", attr);
              continue;
            }

            const spm = await queryRunner.manager.findOne(
              SpecialPermissionsMaster,
              {
                where: {
                  module_id: attr.moduleId,
                  submodule_id: attr.submoduleId,
                  attr_key: attr.attrKey,
                },
              }
            );

            if (!spm) {
              console.warn("⚠️ SPM not found:", attr);
              continue;
            }

            const newAttr = queryRunner.manager.create(PolicyAttribute, {
              role_id: dto.roleId.toString(),
              special_permission_master_id: spm.id.toString(),
            });

            await queryRunner.manager.save(newAttr);

          } catch (err) {
            console.error("❌ Error saving attr:", attr, err);
            throw err; // ✅ FIX
          }

        }
      }


     /** ================= ROLE UPDATE ================= */

if (dto.roleData) {

 const normalizedRoleName = dto.roleData.name
  ?.toLowerCase()
  .replace(/[^a-z0-9]/g, '');

if (!normalizedRoleName) {
  throw new HttpException(
    {
      status: HttpStatus.BAD_REQUEST,
      message: 'Please enter a valid role name. Spaces and special characters alone are not allowed.',
    },
    HttpStatus.BAD_REQUEST,
  );
}
  // Check duplicate role name, excluding current role
  const existingRole = await queryRunner.manager
    .getRepository(Roles)
    .createQueryBuilder('role')
    .where('role.role_id != :roleId', {
      roleId: dto.roleId,
    })
    .andWhere('role.is_active = :isActive', {
      isActive: true,
    })
    .andWhere('role.is_deleted = :isDeleted', {
      isDeleted: false,
    })
    .andWhere(
      `REGEXP_REPLACE(
        LOWER(role.role_name),
        '[^[:alnum:]]',
        '',
        'g'
      ) = :normalizedRoleName`,
      { normalizedRoleName },
    )
    .getOne();

  if (existingRole) {
    throw new HttpException(
      {
        status: HttpStatus.CONFLICT,
        message: `Role name '${dto.roleData.name}' already exists`,
      },
      HttpStatus.CONFLICT,
    );
  }

  // Update role
  await queryRunner.manager.update(
    Roles,
    { role_id: dto.roleId },
    {
      role_name: dto.roleData.name,
      role_description: dto.roleData.description ?? null,
      is_outside_organization: dto.roleData.isExternal ?? false,
      is_compulsary: dto.roleData.is2FA ?? false,
    },
  );
}

      await queryRunner.commitTransaction();


      await this.redisService.delByPattern("orgnization-roles:*");
      await this.redisService.delByPattern("orgnizationprofile-policiesrole:*");

      return results;

    } catch (error) {

      console.error("❌ Critical error", error);

      await queryRunner.rollbackTransaction();
      throw error;

    } finally {

      await queryRunner.release();

    }
  }
  async getRolesByPermission(query: GetRolesByPermissionDto) {

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    try {


      const { module_code, submodule_code, action_code } = query;

      /**
       * 1️⃣ Fetch Module
       */
      const module = await queryRunner.manager.findOne(Module, {
        where: { code: module_code },
      });


      if (!module) {
        console.warn(`⚠️ Module not found for code: ${module_code}`);
        return {
          success: true,
          role_ids: [],
        };
      }

      /**
       * 2️⃣ Fetch Submodule
       */
      const submodule = await queryRunner.manager.findOne(SubModule, {
        where: { code: submodule_code },
      });


      if (!submodule) {
        console.warn(`⚠️ Submodule not found for code: ${submodule_code}`);
        return {
          success: true,
          role_ids: [],
        };
      }

      /**
       * 3️⃣ Fetch Action
       */
      const action = await queryRunner.manager.findOne(Action, {
        where: { code: action_code },
      });


      if (!action) {
        console.warn(`⚠️ Action not found for code: ${action_code}`);
        return {
          success: true,
          role_ids: [],
        };
      }

      /**
       * 4️⃣ Query Casbin Rules
       */

      const roles = await queryRunner.manager
        .createQueryBuilder(CasbinRule, 'cr')
        .select('cr.v0', 'role_id')
        .where('cr.ptype = :ptype', { ptype: 'p' })
        .andWhere('cr.v1 = :moduleId', { moduleId: module.id })
        .andWhere('cr.v2 = :actionId', { actionId: action.id })
        .andWhere('cr.v5 = :submoduleId', { submoduleId: submodule.id })
        .andWhere('cr.isAllowed = true')
        .getRawMany();


      const roleIds = [...new Set(roles.map((r) => Number(r.role_id)))];


      return {
        success: true,
        role_ids: roleIds,
      };

    } catch (error) {

      console.error('❌ Error in getRolesByPermission:', error);

      return {
        success: false,
        message: 'Failed to fetch roles by permission',
        error: safeErrorMessage(error),
      };

    } finally {

      await queryRunner.release();

    }
  }
}
