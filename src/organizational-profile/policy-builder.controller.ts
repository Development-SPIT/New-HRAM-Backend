import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { requireAuthContext, roleHasSpecialPermission, SUPER_ADMIN_ROLE_ID } from '../common/session/special-permission';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GetRolesByPermissionDto } from './dto/casbin/get-roles-by-permission.dto';
import { UpsertMultiplePoliciesNestedDto } from './dto/casbin/update-role-policy.dto';
import { CasbinRule } from './entity/policy-builder/casbin-rule.entity';
import { PolicyBuilderService } from './policy-builder.service';
@UseGuards(ApiKeyGuard, JwtAuthGuard)
@Controller('policy-builder')
export class PolicyBuilderController {
  constructor(
    private readonly service: PolicyBuilderService,
    @InjectRepository(CasbinRule) private readonly casbinRuleRepo: Repository<CasbinRule>,
  ) { }





  @Get('role-policies')
  async getPoliciesByRole(@Query('roleId') role: string, @Req() req: Request) {
    if (!/^\d{1,9}$/.test(String(role ?? '')) || Number(role) <= 0) {
      throw new BadRequestException('roleId must be a positive integer');
    }
    await this.assertCanReadRolePolicy(req, role);
    return this.service.getPoliciesByRole(role);
  }

  /**
   * A user may always read their OWN role's policy. Reading another role needs
   * Roles & Permission access (view, edit or add) granted to the caller's role.
   */
  async assertCanReadRolePolicy(req: Request, role: string): Promise<void> {
    const ctx = requireAuthContext(req);
    if (String(role) === String(ctx.roleId)) return;
    if (Number(ctx.roleId) === SUPER_ADMIN_ROLE_ID) return;
    const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
    let allowed = false;
    try {
      const mine: any = await this.service.getPoliciesByRole(String(ctx.roleId), ctx.organizationSchema);
      allowed = !!mine?.modules?.some(
        (m: any) =>
          norm(m.name) === 'organization setting' &&
          m.submodules?.some(
            (s: any) =>
              norm(s.name) === 'roles & permission' &&
              s.actions?.some((a: any) => ['view', 'edit', 'add'].includes(norm(a.code)) && a.isAllowed === true),
          ),
      );
    } catch {
      allowed = false;
    }
    if (!allowed) throw new ForbiddenException('You do not have permission');
  }


  @Post('upsert-multiple')
  @RequirePermission('Organization Setting', 'EDIT', 'Roles & Permission')
  async upsertMultiple(@Body() dto: UpsertMultiplePoliciesNestedDto, @Req() req: Request) {
    const roleId = Number((dto as any)?.roleId);
    if (!Number.isSafeInteger(roleId) || roleId <= 0) {
      throw new BadRequestException('roleId must be a positive integer');
    }
    // The Super Admin role is not editable through the API, even as a no-op
    // save. Its access cannot be reduced by anyone, including itself.
    if (roleId === SUPER_ADMIN_ROLE_ID) {
      throw new ForbiddenException('The Super Admin role cannot be modified');
    }
    // Otherwise a role that may edit roles could give itself this right.
    const ctx = requireAuthContext(req);
    if (
      Number(ctx.roleId) !== SUPER_ADMIN_ROLE_ID &&
      dto.attrs?.some((attr) => attr.attrKey === 'change_password') &&
      !(await roleHasSpecialPermission(
        this.casbinRuleRepo.manager,
        ctx.organizationSchema,
        roleId,
        'change_password',
      ))
    ) {
      throw new ForbiddenException('Only the Super Admin can give the Change Password permission');
    }
    return this.service.upsertMultiplePoliciesNested(dto);
  }


  @Get('roles-by-permission')
  @RequirePermission('Organization Setting', 'VIEW', 'Roles & Permission')
  async getRolesByPermission(@Query() query: GetRolesByPermissionDto) {
    return this.service.getRolesByPermission(query);
  }
}

