import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSION = 'required_permission';

export interface RequiredPermission {
  module: string;
  action: string;
  submodule?: string;
}

export const RequirePermission = (
  module: string,
  action: string,
  submodule?: string,
) =>
  SetMetadata<string, RequiredPermission>(REQUIRED_PERMISSION, {
    module,
    action,
    submodule,
  });
