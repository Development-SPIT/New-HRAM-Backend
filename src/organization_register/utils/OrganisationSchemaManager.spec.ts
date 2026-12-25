import { OrganizationSchemaManager } from './OrganisationSchemaManager';

/** Records every statement instead of running it. */
function setup(options: { failOn?: RegExp; schema?: string } = {}) {
  const statements: string[] = [];
  const savedUsers: any[] = [];
  let committed = false;

  const query = jest.fn(async (sql: string) => {
    statements.push(sql);
    if (options.failOn?.test(sql)) throw new Error('script failed');
    // The seed scripts compare the number of inserted rows with this constant.
    if (/RETURNING 1/.test(sql)) {
      const rows = sql.match(/^\s*\('[A-Z_]+'.*$/gm)?.join('') ?? '';
      return new Array((rows.match(/\('/g) ?? []).length).fill({});
    }
    return [];
  });
  const manager = {
    query,
    getRepository: () => ({
      save: async (user: any) => savedUsers.push({ ...user }),
    }),
  };
  const dataSource: any = {
    query: jest.fn(),
    transaction: async (work: any) => {
      await work(manager);
      committed = true;
    },
  };
  const http: any = { post: jest.fn() };
  const notifications: any = {
    triggerEventNotification: jest.fn().mockResolvedValue(undefined),
  };
  const user: any = {
    user_id: 7,
    business_email: 'owner@example.com',
    otp: '123456',
    verified: false,
    org_billing_id: 11,
    organization: {
      organization_id: 3,
      organization_name: 'Acme',
      organization_schema_name: options.schema ?? 'acme',
      industry_type_id: 1,
    },
  };
  return {
    run: () =>
      new OrganizationSchemaManager(
        dataSource,
        http,
        notifications,
      ).createOrganizationSchemaAndTables(user),
    statements,
    savedUsers,
    dataSource,
    http,
    notifications,
    isCommitted: () => committed,
  };
}

describe('OrganizationSchemaManager', () => {
  afterEach(() => delete process.env.BILLING_HRMS_ENABLED);

  it('runs every statement inside the transaction', async () => {
    const t = setup();
    await t.run();
    expect(t.isCommitted()).toBe(true);
    expect(t.dataSource.query).not.toHaveBeenCalled();
  });

  it('never reuses an existing schema', async () => {
    const t = setup();
    await t.run();
    expect(t.statements[0]).toBe('CREATE SCHEMA org_acme');
  });

  it('creates no asset, location, vendor or budget objects', async () => {
    const t = setup();
    await t.run();
    expect(t.statements.join('\n')).not.toMatch(
      /asset|location_id|location_types|vendor|budget|depreciation|it_act|discovery/i,
    );
  });

  it('refuses an unsafe schema name before touching the database', async () => {
    const t = setup({ schema: 'acme; DROP SCHEMA public' });
    await expect(t.run()).rejects.toThrow('Invalid organization schema name.');
    expect(t.statements).toHaveLength(0);
  });

  it('sends nothing when a script fails', async () => {
    const t = setup({ failOn: /CREATE TABLE IF NOT EXISTS org_acme\.branches/ });
    await expect(t.run()).rejects.toThrow('script failed');
    expect(t.isCommitted()).toBe(false);
    expect(t.notifications.triggerEventNotification).not.toHaveBeenCalled();
    expect(t.http.post).not.toHaveBeenCalled();
  });

  it('stores only the hash of the temporary password', async () => {
    const t = setup();
    await t.run();
    const sent =
      t.notifications.triggerEventNotification.mock.calls[0][0].contextData
        .updatedUser.temp_password;
    expect(sent.length).toBeGreaterThanOrEqual(16);
    expect(t.savedUsers[0]).toMatchObject({ verified: true, otp: null });
    expect(t.savedUsers[0].password).toMatch(/^\$2[aby]\$12\$/);
    expect(JSON.stringify(t.savedUsers)).not.toContain(sent);
  });

  it('does not call Billing until Billing knows HRMS', async () => {
    const t = setup();
    await t.run();
    expect(t.http.post).not.toHaveBeenCalled();
  });
});
