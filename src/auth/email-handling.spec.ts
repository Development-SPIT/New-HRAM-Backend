import { readFileSync } from 'fs';
import { join } from 'path';
import { UserRepository } from '../user/user.repository';
import { AuthService } from './auth.service';

// Mail templates render at import time, which Jest cannot run here.
jest.mock('@react-email/render', () => ({ render: () => Promise.resolve('') }));
jest.mock('../common/logging/security-logger', () => ({
  SecurityLogger: { log: jest.fn() },
  redactEmail: (email: string) => email,
}));

describe('e-mail handling in sign-up, login and password reset', () => {
  const NEUTRAL = 'If an account exists with this email address, a verification code has been sent.';
  const account = {
    user_id: 7,
    business_email: 'try.example+work@gmail.com',
    invite_status: 'ACCEPTED',
    first_name: 'Try',
    last_name: 'Example',
  };

  const build = (found: object | null) => {
    const userRepository = {
      findByEmail: jest.fn().mockResolvedValue(found),
      update: jest.fn(),
    };
    const notificationHelper = { triggerEventNotification: jest.fn().mockResolvedValue(undefined) };
    const redisService = { incrWithExpiry: jest.fn().mockResolvedValue(1), del: jest.fn() };
    const service = Object.assign(Object.create(AuthService.prototype), {
      userRepository,
      notificationHelper,
      redisService,
    }) as AuthService;
    return { service, userRepository, notificationHelper, redisService };
  };

  it('keeps dots and +tags when an account is registered', () => {
    const source = readFileSync(
      join(__dirname, '../organization_register/organization.service.ts'),
      'utf8',
    );
    expect(source).not.toContain('replace(/\\./g');
  });

  it('answers the same for registered, unknown and expired addresses', async () => {
    for (const found of [account, null, { ...account, invite_status: 'EXPIRED' }]) {
      const result = await build(found).service.sendOtpForPasswordReset('try.example+work@gmail.com');
      expect(result).toEqual({ status: 200, message: NEUTRAL, data: null });
    }
  });

  it('sends the code to the address exactly as registered', async () => {
    const { service, notificationHelper } = build(account);
    await service.sendOtpForPasswordReset('TRY.Example+work@Gmail.com');
    expect(
      notificationHelper.triggerEventNotification.mock.calls[0][0].recipients[0].recipient_email,
    ).toBe('try.example+work@gmail.com');
  });

  it('sends nothing for an unknown address', async () => {
    const { service, notificationHelper, userRepository } = build(null);
    await service.sendOtpForPasswordReset('nobody@example.com');
    expect(notificationHelper.triggerEventNotification).not.toHaveBeenCalled();
    expect(userRepository.update).not.toHaveBeenCalled();
  });

  it('rejects and locks a wrong code identically for unknown and real addresses', async () => {
    for (const found of [{ ...account, otp: '111111' }, null]) {
      const { service, redisService } = build(found);
      await expect(service.verifyForgotPasswordOtp('a@example.com', '000000')).rejects.toThrow(
        'Invalid or expired OTP.',
      );
      redisService.incrWithExpiry.mockResolvedValue(5);
      await expect(service.verifyForgotPasswordOtp('a@example.com', '000000')).rejects.toThrow(
        'Too many incorrect codes',
      );
    }
  });

  it('looks accounts up without regard to letter case', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };
    const repository = Object.assign(Object.create(UserRepository.prototype), {
      createQueryBuilder: () => qb,
    }) as UserRepository;

    await repository.findByEmail('A@Example.com');
    await repository.findUserWithMobileNumber('A@Example.com');

    for (const [condition] of qb.where.mock.calls) {
      expect(condition).toContain('LOWER(user_register_login.users_business_email) = LOWER(');
    }
  });
});
