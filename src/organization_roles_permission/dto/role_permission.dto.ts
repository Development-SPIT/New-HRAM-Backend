import { Allow } from 'class-validator';

export class CreateRoleWithPermissionsDto {
    @Allow()
    roleName: string;

    @Allow()
    roledescription: string;

    @Allow()
    permissions: any[]; // Accepts the array of JSON objects as it is

    @Allow()
    role_type: any;

    @Allow()
    is_compulsary: boolean;

    @Allow()
    is_outside_organization: boolean;
}
  

  