import 'reflect-metadata';
import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AuditTrailInterceptor, matchAuditRule } from './audit-trail.interceptor';
import { SecurityLogger } from './security-logger';

@Controller('organizational-profile')
class Org {
  @Post('insert-new-user') add(@Body() b: any) { return { status: 200, secret: b.password }; }
  @Post('activate-users') bad() { throw new (require('@nestjs/common').ForbiddenException)('no'); }
  @Post('export-users-excel') exp(@Res() res: any) { return res.status(200).send('file'); }
  @Get('download-user-excle-import-template') tpl() { return 'tpl'; }
  @Get('fetchAllUsers') list() { return []; }
}
@Controller('policy-builder')
class Pol { @Post('upsert-multiple') up() { return { ok: true }; } }
@Controller('hr/reports')
class Rep { @Post('users/export') e() { return 'x'; } }

describe('AuditTrailInterceptor', () => {
  let app: NestExpressApplication, url: string, spy: jest.SpyInstance;
  beforeEach(async () => {
    spy = jest.spyOn(SecurityLogger, 'log').mockReturnValue({});
    const mod = await Test.createTestingModule({
      controllers: [Org, Pol, Rep],
      providers: [{ provide: APP_INTERCEPTOR, useClass: AuditTrailInterceptor }],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>();
    await app.listen(0);
    url = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterEach(async () => { spy.mockRestore(); await app.close(); });
  const post = (p: string, body: any = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const wait = () => new Promise((r) => setTimeout(r, 30));

  it('logs a user change once, with no body or response data', async () => {
    const r = await post('/organizational-profile/insert-new-user?x=1', { password: 'TopSecret1' });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ status: 200, secret: 'TopSecret1' }); // response unchanged
    await wait();
    expect(spy).toHaveBeenCalledTimes(1);
    const [svc, ev, sev, d] = spy.mock.calls[0] as any;
    expect([svc, ev, sev]).toEqual(['hrms-backend', 'USER_CHANGED', 'info']);
    expect(d).toMatchObject({ action: 'user_created', route: '/organizational-profile/insert-new-user', method: 'POST', status: 201 });
    expect(JSON.stringify(d)).not.toContain('TopSecret1');
  });

  it('logs role changes and exports (also with @Res and nested paths)', async () => {
    await post('/policy-builder/upsert-multiple');
    await post('/organizational-profile/export-users-excel');
    await post('/hr/reports/users/export');
    await wait();
    expect(spy.mock.calls.map((c: any) => c[1])).toEqual(['ROLE_CHANGED', 'DATA_EXPORTED', 'DATA_EXPORTED']);
  });

  it('does not log failed calls, templates or normal reads', async () => {
    expect((await post('/organizational-profile/activate-users')).status).toBe(403);
    await fetch(url + '/organizational-profile/download-user-excle-import-template');
    await fetch(url + '/organizational-profile/fetchAllUsers');
    await wait();
    expect(spy).not.toHaveBeenCalled();
  });

  it('never breaks the request if logging throws', async () => {
    spy.mockImplementation(() => { throw new Error('log down'); });
    const r = await post('/policy-builder/upsert-multiple');
    expect(r.status).toBe(201);
  });

  it('rule matching', () => {
    expect(matchAuditRule('/x/exportUsersCSV', 'GET')?.event).toBe('DATA_EXPORTED');
    expect(matchAuditRule('/x/export-branches-excel2', 'POST')?.event).toBe('DATA_EXPORTED');
    expect(matchAuditRule('/x/download-user-template', 'GET')).toBeUndefined();
    expect(matchAuditRule('/roles-permissions/delete-role-permissions', 'POST')?.event).toBe('ROLE_CHANGED');
    expect(matchAuditRule('/other/insert-new-user', 'POST')).toBeUndefined();
  });
});
