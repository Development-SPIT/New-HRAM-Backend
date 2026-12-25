import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { createGlobalValidationPipe } from './validation-pipe';
import { ResendOtpDto } from '../../organization_register/dto/resend-otp.dto';

const CV_DECORATORS = new Set([
  'Allow',
  'IsString',
  'IsNumber',
  'IsInt',
  'IsBoolean',
  'IsArray',
  'IsObject',
  'IsOptional',
  'IsEnum',
  'IsDate',
  'IsDateString',
  'IsEmail',
  'IsUUID',
  'IsNotEmpty',
  'IsIn',
  'IsUrl',
  'IsPositive',
  'IsNegative',
  'IsDecimal',
  'IsNumberString',
  'IsBooleanString',
  'IsDefined',
  'ValidateNested',
  'ValidateIf',
  'Validate',
  'Min',
  'Max',
  'MinLength',
  'MaxLength',
  'Length',
  'Matches',
  'ArrayMinSize',
  'ArrayMaxSize',
  'ArrayNotEmpty',
  'ArrayUnique',
  'IsJSON',
  'IsHexColor',
  'IsIP',
  'IsMACAddress',
  'IsPort',
  'IsSemVer',
  'IsStrongPassword',
  'Equals',
  'NotEquals',
]);

function findUndecoratedProps(relPath: string, className: string): string[] {
  const fullPath = path.resolve(__dirname, '../..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const sf = ts.createSourceFile(fullPath, src, ts.ScriptTarget.Latest, true);
  const missing: string[] = [];

  sf.forEachChild((node) => {
    if (!ts.isClassDeclaration(node) || node.name?.text !== className) return;
    for (const member of node.members) {
      if (!ts.isPropertyDeclaration(member)) continue;
      const decorators = ts.canHaveDecorators(member)
        ? ts.getDecorators(member) ?? []
        : [];
      const hasCv = decorators.some((d) => {
        const expr = d.expression;
        if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
          return CV_DECORATORS.has(expr.expression.text);
        }
        if (ts.isIdentifier(expr)) {
          return CV_DECORATORS.has(expr.text);
        }
        return false;
      });
      if (!hasCv) {
        missing.push(member.name.getText(sf));
      }
    }
  });

  return missing;
}

describe('HRMS DTO whitelist safety (AST + runtime)', () => {
  const targets: Array<[string, string]> = [
    ['organization_register/dto/resend-otp.dto.ts', 'ResendOtpDto'],
    ['organization_roles_permission/dto/role_permission.dto.ts', 'CreateRoleWithPermissionsDto'],
    ['organizational-profile/dtos/notificaiton.dto.ts', 'CreateNotificationDto'],
    ['support/dto/create-support-message.dto.ts', 'CreateSupportMessageDto'],
  ];

  it.each(targets)(
    '%s -> %s has no undecorated properties',
    (relPath, className) => {
      expect(findUndecoratedProps(relPath, className)).toEqual([]);
    },
  );

  it('whitelist mode keeps known fields and drops unknown ones', async () => {
    const pipe = createGlobalValidationPipe({ VALIDATION_PIPE_MODE: 'whitelist' });
    const known = { userId: 5, required_for: 'Password Reset' };
    const result = await pipe.transform(
      { ...known, extraFieldShouldBeDropped: 'evil' },
      { type: 'body', metatype: ResendOtpDto },
    );
    expect(result).toEqual(known);
  });
});
