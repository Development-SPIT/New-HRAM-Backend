import {
  BadRequestException,
  ForbiddenException,
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { AuthService } from 'src/auth/auth.service';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import { RedisService } from 'src/common/redis/redis.service';
import { buildPasswordLink } from 'src/common/session/password-reset-token';
import { revokeSockets } from 'src/common/session/socket-revoke';
import { SUPER_ADMIN_ROLE_ID } from 'src/common/session/special-permission';
import { RegisterOrganization } from 'src/organization_register/entities/register-organization.entity';
import {
  InviteStatus,
  RegisterUserLogin,
} from 'src/organization_register/entities/register-user-login.entity';
import { User } from '../entity/organizational-user.entity';

/** Password reset and change by an administrator. */
@Injectable()
export class UserPasswordService {
  constructor(
    private readonly redisService: RedisService,
    private readonly notificationHelper: NotificationHelper,

    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthService,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUser: Repository<RegisterUserLogin>,

    @InjectRepository(RegisterOrganization)
    private readonly registerOrganization: Repository<RegisterOrganization>,
  ) {}

  async sendResetPasswordEmailByAdmin(
    userId: number,
    decrypted_system_user_id: number,
  ) {
    // 1️⃣ Get user
    const user = await this.userRepository.findOne({
      where: { user_id: userId },
    });

    if (!user || !user.register_user_login_id) {
      throw new NotFoundException('User not found');
    }

    // 2️⃣ Get login user
    const loginUser = await this.registerUser.findOne({
      where: { user_id: user.register_user_login_id },
    });

    if (!loginUser) {
      throw new NotFoundException('Login user record not found');
    }

    // 3️⃣ Get organization
    const org = await this.registerOrganization.findOne({
      where: { organization_id: loginUser.organization_id },
    });

    // 4️⃣ Get admin info
    const admin = await this.authService.fetchUserLoginProfile(
      Number(decrypted_system_user_id),
    );

    // 5️⃣ Create reset URL
    // Signed, expiring, single-use link — never a bare userId (account takeover).
    const resetUrl = await buildPasswordLink(loginUser, 'reset');

    // 6️⃣ Update flag
    await this.registerUser.update(
      { user_id: loginUser.user_id },
      { passwordReset: 'Y' },
    );

    // ✅ Moved outside transaction (though no transaction here, but following same pattern)
    // Build notification data
    const notificationData = {
      loginUser,
      admin,
      org,
      resetUrl,
    };

    // ==============================
    // NOTIFICATION FLOW (FIRE-AND-FORGET)
    // ==============================

    // ✅ Fire notification asynchronously - doesn't block response
    this.sendResetPasswordNotificationAsync(notificationData).catch((err) =>
      console.error('Reset password notification error (non-blocking):', err),
    );

    // ✅ Return response immediately without waiting for notification
    return {
      status: HttpStatus.OK,
      message: `Reset password email sent to ${loginUser.business_email}`,
    };
  }

  // ✅ Separate private method — runs async after response is returned
  private async sendResetPasswordNotificationAsync(notificationData: {
    loginUser: any;
    admin: any;
    org: any;
    resetUrl: string;
  }) {
    const { loginUser, admin, org, resetUrl } = notificationData;

    try {
      const recipients: NotificationRecipient[] = [
        {
          recipient_type: 'user',
          recipient_id: String(loginUser.user_id),
          recipient_email: loginUser.business_email,
          recipient_contact: loginUser.phone_number,
        },
      ];

      // ✅ Correct Event ID for reset password
      const EVENT_ID = 36; // <-- change based on your DB (IMPORTANT)

      const contextData = {
        updatedUser: {
          first_name: loginUser.first_name,
          last_name: loginUser.last_name,
          redirection_link: resetUrl,
          users_business_email: loginUser.business_email,
        },
        adminUser: {
          first_name: admin.first_name,
          last_name: admin.last_name,
        },
        organization: {
          name: org?.organization_name,
        },
      };


      await this.notificationHelper.triggerEventNotification({
        eventId: EVENT_ID,
        contextData,
        recipients,
        meta: { trace_id: `RESET_PASSWORD_${loginUser.user_id}` },
      });

    } catch (err) {
      console.error(
        `Failed to send reset password notification for user ${loginUser?.user_id}:`,
        err,
      );
      // ✅ continues — one failure won't block the response
    }
  }

  /**
   * 400 for a bad target id or a password that breaks the app's password
   * rule (8-128 chars with upper, lower and a digit — same as the sign-in
   * flows). Runs before any lookup so a bad value can never reach the DB.
   */
  assertAdminPasswordInput(userId: unknown, newPassword: unknown): void {
    const id = Number(userId);
    if (!Number.isSafeInteger(id) || id <= 0 || !newPassword) {
      throw new BadRequestException('User ID and new password are required');
    }
    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      throw new BadRequestException(
        'Password must be at least 8 characters and contain uppercase, lowercase and a number.',
      );
    }
  }

  async changeUserPasswordByAdmin(
    userId: number,
    newPassword: string,
    sendEmailNotification: boolean,
    decrypted_system_user_id: number,
    callerRoleId: number | null,
  ) {
    this.assertAdminPasswordInput(userId, newPassword);

    // 0️⃣ Password Strength Regex Check (Min 8 chars, Upper, Lower, Digit, Special)
    // 1️⃣ Who is calling. The right itself (Users > Change Password) is checked in the controller.
    const admin = await this.authService.fetchUserLoginProfile(
      Number(decrypted_system_user_id),
    );

    if (!admin) {
      throw new UnauthorizedException(
        'Admin session is invalid or user not found',
      );
    }

    // 2️⃣ Get user record
    let user = await this.userRepository.findOne({
      where: { user_id: userId },
    });

    let loginUser: any = null;

    // `userId` is a TENANT user id. It is resolved only inside the caller's
    // tenant schema; the old fallback that looked the same number up as a
    // PUBLIC account id could reach a user of another organisation.
    if (user && user.register_user_login_id) {
      loginUser = await this.registerUser.findOne({
        where: { user_id: user.register_user_login_id },
      });
    }

    if (!loginUser) {
      throw new NotFoundException('User login record not found');
    }

    // 3️⃣ USER STATUS RESTRICTION CHECKS
    if (loginUser.is_deleted === 1) {
      throw new NotFoundException('User account has been deleted.');
    }

    if (Number(loginUser.is_active) !== 1) {
      throw new BadRequestException(
        'Cannot change password for a deactivated user. Please activate the user account first.',
      );
    }

    if (loginUser.invite_status === InviteStatus.INVITED) {
      throw new BadRequestException(
        'User has not accepted the invitation yet. Please resend the invitation link instead.',
      );
    }

    if (loginUser.invite_status === InviteStatus.EXPIRED) {
      throw new BadRequestException(
        'User invitation has expired. Please resend an invitation link to set up credentials.',
      );
    }

    if (loginUser.invite_status === InviteStatus.REVOKED) {
      throw new BadRequestException('User invitation has been revoked.');
    }

    // 4️⃣ The Super Admin's password can only be changed by a Super Admin
    if (
      (Number(user.role_id) === SUPER_ADMIN_ROLE_ID || loginUser.is_primary_user === 'Y') &&
      callerRoleId !== SUPER_ADMIN_ROLE_ID
    ) {
      throw new ForbiddenException(
        'Only the Super Admin can change the password of a Super Admin.',
      );
    }

    //  PREVENT PASSWORD REUSE

    if (loginUser.password && typeof loginUser.password === 'string') {
      const isSameAsCurrent = await bcrypt.compare(
        newPassword,
        loginUser.password,
      );
      if (isSameAsCurrent) {
        throw new BadRequestException(
          'New password cannot be the same as your current password. Please choose a different password.',
        );
      }
    }

    // 5️⃣ Hash new password using bcrypt (10 salt rounds)
    const hashedPassword = await bcrypt.hash(newPassword, 12);

    // 6️⃣ Update register_user_login table (Completed password flags, ACCEPTED status, revoke session)
    await this.registerUser.update(
      { user_id: loginUser.user_id },
      {
        password: hashedPassword,
        passwordSet: true,
        verified: true,
        passwordReset: 'N',
        force_password_change: false,
        invite_status: InviteStatus.ACCEPTED,
        invite_expires_at: null,
        refreshToken: null, // 🔒 Invalidate active sessions
      },
    );

    // 🧹 Clear cached user list in Redis so Admin UI reflects ACTIVE immediately
    await this.redisService.delByPattern('organization-users:*');

    // End every session of that user — a new password must log them out.
    await this.registerUser.query(
      `UPDATE public.sessions
          SET is_active = false, force_logout = true, logout_at = NOW(), refresh_token = NULL
        WHERE user_id = $1 AND is_active = true`,
      [loginUser.user_id],
    );
    revokeSockets({ systemUserId: loginUser.user_id });

    // 7️⃣ Update tenant schema users table if available
    const org = await this.registerOrganization.findOne({
      where: { organization_id: loginUser.organization_id },
    });

    if (org && org.organization_schema_name) {
      const orgSchema = `org_${org.organization_schema_name}`;
      try {
        await this.userRepository.query(
          `UPDATE ${orgSchema}.users SET password = $1, updated_at = NOW() WHERE register_user_login_id = $2`,
          [hashedPassword, loginUser.user_id],
        );
      } catch (schemaErr) {
        console.error('Error updating tenant schema user password:', schemaErr);
      }
    }

    // 8️⃣ Send email notification if checked
    if (sendEmailNotification && loginUser.business_email) {
      this.sendPasswordUpdatedNotificationAsync({
        loginUser,
        admin,
        org,
        newPassword,
      }).catch((err) =>
        console.error(
          'Password update notification error (non-blocking):',
          err,
        ),
      );
    }

    return {
      status: HttpStatus.OK,
      message: `Password updated successfully for ${loginUser.first_name || 'user'}`,
    };
  }

  private async sendPasswordUpdatedNotificationAsync(notificationData: {
    loginUser: any;
    admin: any;
    org: any;
    newPassword: string;
  }) {
    const { loginUser, admin, org, newPassword } = notificationData;

    try {
      const recipients: NotificationRecipient[] = [
        {
          recipient_type: 'user',
          recipient_id: String(loginUser.user_id),
          recipient_email: loginUser.business_email,
          recipient_contact: loginUser.phone_number,
        },
      ];

      const EVENT_ID = 62;

      const contextData = {
        updatedUser: {
          first_name: loginUser.first_name,
          last_name: loginUser.last_name,
          username: loginUser.username || loginUser.business_email,
          users_business_email: loginUser.business_email,
          new_password: newPassword,
        },
        subscription: {
          organizationName: org?.organization_name || 'Norbik HRMS',
        },
        adminUser: {
          first_name: admin?.first_name || 'Admin',
          last_name: admin?.last_name || '',
        },
        organization: {
          name: org?.organization_name || 'Norbik HRMS',
          organizationName: org?.organization_name || 'Norbik HRMS',
        },
      };

      await this.notificationHelper.triggerEventNotification({
        eventId: EVENT_ID,
        contextData,
        recipients,
        meta: { trace_id: `PASSWORD_UPDATE_${loginUser.user_id}` },
      });

    } catch (err) {
      console.error(
        `Failed to send password update notification for user ${loginUser?.user_id}:`,
        err,
      );
    }
  }
}
