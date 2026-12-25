import { NotificationHelper } from './notifications.helper';

describe('NotificationHelper while Billing does not know HRMS', () => {
  const options = { eventId: 13, contextData: {}, recipients: [] };
  let helper: NotificationHelper;
  let api: { get: jest.Mock; post: jest.Mock };

  beforeEach(() => {
    process.env.BILLING_API_URL = 'http://billing.test';
    helper = new NotificationHelper({ get: () => undefined } as any);
    api = {
      get: jest.fn().mockResolvedValue({
        data: { success: true, data: { notifications: { email: [{}] } } },
      }),
      post: jest.fn().mockResolvedValue({ status: 200, data: { success: true } }),
    };
    (helper as any).billingApi = api;
  });
  afterEach(() => delete process.env.BILLING_HRMS_ENABLED);

  it('sends nothing, because Billing would store it in Asset', async () => {
    await expect(helper.triggerEventNotification(options)).rejects.toMatchObject({ status: 503 });
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends with the HRMS source once Billing is ready', async () => {
    process.env.BILLING_HRMS_ENABLED = 'true';
    await helper.triggerEventNotification(options);
    expect(api.post.mock.calls[0][1].meta.source).toBe('hrms-backend');
  });
});
