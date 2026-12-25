jest.mock('src/common/mail/render-email', () => ({
  renderEmail: jest.fn().mockResolvedValue('<p/>'),
  EmailTemplate: {},
}));
process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';

import { ServiceUnavailableException } from '@nestjs/common';
import { SupportService } from './support.service';

const dto = { name: 'A', email: 'a@b.co', subject: 'Help', message: 'Hello' };
const setup = (sendEmail: jest.Mock) =>
  new SupportService(null, { sendEmail } as any, {} as any, null, null, null);

describe('sendMessage', () => {
  it('fails when the support team did not get the message', async () => {
    const sendEmail = jest.fn().mockRejectedValue(new ServiceUnavailableException());
    await expect(setup(sendEmail).sendMessage(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('succeeds when only the copy for the sender fails', async () => {
    const sendEmail = jest
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(new Error('bounced'));
    await expect(setup(sendEmail).sendMessage(dto)).resolves.toMatchObject({ success: true });
    expect(sendEmail.mock.calls[1][0]).toBe('a@b.co');
  });
});
