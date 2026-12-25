import { Controller, Get, Post, Body, Patch, Param, Delete, Put, UseGuards, Req, Res, Query, HttpStatus } from '@nestjs/common';
import { RolesPermissionsService } from './roles_permissions.service';
import { ApiKeyGuard } from 'src/auth/api-key.guard';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { RequirePermission } from 'src/auth/require-permission.decorator';
import { decrypt, encrypt } from 'src/common/encryption_decryption/crypto-utils';
import { DeleteRoleDto } from './dto/delete-roles_permission.dto';
import { CreateRoleWithPermissionsDto } from 'src/organization_roles_permission/dto/role_permission.dto';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

@Controller('roles-permissions')
export class RolesPermissionsController {
  constructor(private readonly rolesPermissionsService: RolesPermissionsService) { }


  @Get('getAll')
@RequirePermission('Organization Setting', 'VIEW', 'Roles & Permission')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
async findAll(@Query('search') searchQuery: string = '') {
  try {
    return this.rolesPermissionsService.findAll(searchQuery);
  } catch (error) {
    return false;
  }
}

  
  
  // temp service for dropdown 
  
  @Get('getAllRolesForDropdown')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getAllRolesForDropdown() {
    try {
      const dropdownRoles = await this.rolesPermissionsService.getAllRolesForDropdown(); // call the service

      return {
        status: true,
        message: 'Roles fetched successfully',
        data: dropdownRoles, // array of { value, label }
      };
    } catch (error: any) {
      return {
        status: false,
        message: 'Failed to fetch roles',
        error: safeErrorMessage(error),
      };
    }
  }
  


  
  // create role and permission
    @Post('insert_organization_role_permission')
  @RequirePermission('Organization Setting', 'ADD', 'Roles & Permission')
    @UseGuards(ApiKeyGuard, JwtAuthGuard)
    async createRoleWithPermissions(@Body() dto: CreateRoleWithPermissionsDto, @Req() req) {
        const createdBy = req.cookies.system_user_id; // Extract `userId` from cookies

        const encryptedUserId = decrypt(createdBy.toString());
        if (!encryptedUserId) {
            throw new Error('User ID not found in cookies');
        }

        const userId = Number(encryptedUserId); // Convert to number
        if (isNaN(userId)) {
            throw new Error('Invalid decrypted user ID');
        }

        return this.rolesPermissionsService.createOrganizationRolesPermission(dto, userId);
    }



 

  @Post('delete-role-permissions')
  @RequirePermission('Organization Setting', 'DELETE', 'Roles & Permission')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async deleteRoleWithPermissions(@Body() deleteRoleDto: DeleteRoleDto, @Req() req, @Res() res) {
    const deletedRole = await this.rolesPermissionsService.deleteRoleWithPermissions(deleteRoleDto);
    return res.status(HttpStatus.OK).json({
      status: HttpStatus.OK,
      message: 'Role deleted successfully',
      // data: deletedRole,
    });
  }
}
