// NA-3902: bad ticket input must give 400, not 500. No database is used.
jest.mock('../common/encryption_decryption/crypto-utils', () => ({
  decrypt: () => '7',
}));
jest.mock('src/common/mail/mail.service', () => ({ MailService: class {} }));
jest.mock('src/common/mail/mail-config.service', () => ({
  MailConfigService: class {},
}));
jest.mock('src/common/mail/render-email', () => ({
  EmailTemplate: {},
  renderEmail: jest.fn(),
}));
jest.mock('src/common/notifications/notifications.helper', () => ({
  NotificationHelper: class {},
}));
jest.mock('src/organization_register/organization.service', () => ({
  OrganizationService: class {},
}));
jest.mock('./utils/billing.utils', () => ({
  BillingUtil: { post: jest.fn() },
}));
jest.mock('src/auth/internal-hmac', () => ({
  buildInternalHeaders: jest.fn(),
}));

import { SupportService } from './support.service';

const good = {
  subject: 'Printer',
  category: 'Hardware',
  priority: 'High',
  description: 'Not printing',
};

function setup(user: unknown = { user_id: 1, first_name: 'A', last_name: 'B' }) {
  const findOne = jest
    .fn()
    .mockResolvedValueOnce({ user_id: 1 })
    .mockResolvedValueOnce(user);
  const transaction = jest.fn().mockResolvedValue({ ticketId: 42 });
  const dataSource = { getRepository: () => ({ findOne }), transaction };
  const service = new SupportService(
    dataSource as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  jest
    .spyOn(service as any, 'sendSupportTicketNotificationAsync')
    .mockResolvedValue(undefined);
  return { service, transaction };
}

describe('NA-3902 createTicket', () => {
  beforeAll(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each([
    ['missing subject', { subject: undefined }],
    ['blank category', { category: '   ' }],
    ['number as priority', { priority: 5 }],
    ['missing description', { description: '' }],
    ['subject too long', { subject: 'x'.repeat(256) }],
    ['category too long', { category: 'x'.repeat(101) }],
    ['priority too long', { priority: 'x'.repeat(51) }],
  ])('gives 400 for %s and saves nothing', async (_name, change) => {
    const { service, transaction } = setup();
    await expect(
      service.createTicket({ ...good, ...change } as any, 'id'),
    ).rejects.toMatchObject({ status: 400 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('gives 404 when the user does not exist', async () => {
    const { service } = setup(null);
    await expect(service.createTicket(good as any, 'id')).rejects.toMatchObject(
      { status: 404 },
    );
  });

  it('still gives 500 for a database failure', async () => {
    const { service, transaction } = setup();
    transaction.mockRejectedValue(new Error('db down'));
    await expect(service.createTicket(good as any, 'id')).rejects.toMatchObject(
      { status: 500 },
    );
  });

  it('still creates a good ticket', async () => {
    const { service } = setup();
    await expect(
      service.createTicket(good as any, 'id'),
    ).resolves.toMatchObject({ success: true, ticketId: 42 });
  });
});
