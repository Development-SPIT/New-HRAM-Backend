import { userLimitFeatureId } from 'src/common/config/billing-product';
import { randomInt } from 'crypto';
import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CreateOrganizationDto } from './create-organization.dto';

import * as bcrypt from 'bcrypt';
import * as nodemailer from 'nodemailer';
import { MailConfigService } from 'src/common/mail/mail-config.service';
import { MailService } from 'src/common/mail/mail.service';
import { EmailTemplate, renderEmail } from 'src/common/mail/render-email';
import { NotificationHelper } from 'src/common/notifications/notifications.helper';
import { AssetLimitation } from 'src/organizational-profile/public_schema_entity/asset-limitation.entity';
import { ResendOtpDto } from './dto/resend-otp.dto'; // Assuming you create a DTO for the request
import { RegisterOrganization } from './entities/register-organization.entity';
import { RegisterUserLogin } from './entities/register-user-login.entity';
import { OrganizationSchemaManager } from './utils/OrganisationSchemaManager';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

@Injectable()
export class OrganizationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,

    private readonly mailService: MailService,

    private readonly mailConfigService: MailConfigService,

    private readonly httpService: HttpService,

    private readonly notificationHelper: NotificationHelper,

    @InjectRepository(AssetLimitation)
    private readonly assetLimitRepo: Repository<AssetLimitation>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUserLoginRepo: Repository<RegisterUserLogin>,
  ) { }

  private deriveSchemaName(companyName: string): string {
    const schemaName = String(companyName ?? '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!schemaName || schemaName.length > 50) {
      throw new BadRequestException(
        'Organization name must contain valid alphanumeric characters and be under 50 characters.',
      );
    }
    return schemaName;
  }

  private async findExistingOrganization(
    companyName: string,
    schemaName: string,
  ): Promise<RegisterOrganization | null> {
    return this.dataSource
      .getRepository(RegisterOrganization)
      .createQueryBuilder('org')
      .leftJoinAndSelect('org.users', 'users')
      .where('LOWER(org.organization_name) = LOWER(:companyName)', {
        companyName: String(companyName ?? '').trim(),
      })
      .orWhere('org.organization_schema_name = :schemaName', { schemaName })
      .getOne();
  }

  async createOrganization(
    createOrganizationDto: CreateOrganizationDto,
    context: any,
  ): Promise<any> {
    const {
      companyName,
      firstName,
      lastName,
      businessEmail,
      phoneNumber,
      industryId,
      org_billing_id,
    } = createOrganizationDto;

    // console.log('createOrganizationDto', createOrganizationDto);

    // Validate required fields
    if (
      !companyName ||
      !firstName ||
      !lastName ||
      !businessEmail ||
      // !phoneNumber ||
      !industryId
    ) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Validation failed: Missing required fields.',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(businessEmail)) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Invalid email format.',
      });
    }

    // Keep the address exactly as registered (dots and +tags included): it is
    // where OTP and password e-mails are sent. Only case is folded.
    const normalizedEmail = businessEmail.trim().toLowerCase();


    try {
      // 🔍 Check for existing email globally (across all orgs)
      const existingUserGlobal = await this.dataSource
        .getRepository(RegisterUserLogin)
        .findOne({
          where: { business_email: normalizedEmail },
          relations: ['organization'],
        });

      const schemaName = this.deriveSchemaName(companyName);

      // 🔍 Check for existing organization name (case-insensitive) or schema collision
      const existingOrg = await this.findExistingOrganization(
        companyName,
        schemaName,
      );

      // console.log(
      //   'existingUserGlobal,existingOrg',
      //   existingUserGlobal,
      //   existingOrg,
      // );


      // ✅ Check if the phone number already exists
      // const checkPhoneQuery = `
      //   SELECT user_id
      //   FROM public.register_user_login
      //   WHERE phone_number = $1;
      // `;
      // const phoneResult = await this.dataSource.query(checkPhoneQuery, [
      //   createOrganizationDto.phoneNumber,
      // ]);

      // if (phoneResult.length > 0) {
      //   throw new BadRequestException({
      //     statusCode: 400,
      //     message: 'Phone number already exists. Please try logging in.',
      //   });
      // }

      if (phoneNumber) {
        const checkPhoneQuery = `
        SELECT user_id
        FROM public.register_user_login
        WHERE phone_number = $1
          AND LOWER(users_business_email) <> $2;
      `;

        // The same person may submit an unfinished registration again.
        const phoneResult = await this.dataSource.query(checkPhoneQuery, [
          phoneNumber,
          normalizedEmail,
        ]);

        if (phoneResult.length > 0) {
          throw new BadRequestException({
            statusCode: 400,
            message: 'Phone number already exists. Please try logging in.',
          });
        }
      }

      // ✅ CASE 1: Existing Org + Existing Email
      if (
        existingOrg &&
        existingUserGlobal &&
        existingUserGlobal.organization.organization_id ===
          existingOrg.organization_id
      ) {
        if (!existingUserGlobal.verified || !existingUserGlobal.passwordSet) {
          // A prior signup may have been abandoned at OTP verification. Treat
          // this submission as the authoritative pending registration so all
          // later verification and onboarding messages use the latest details.
          existingUserGlobal.first_name = firstName;
          existingUserGlobal.last_name = lastName;
          existingUserGlobal.phone_number = phoneNumber;
          existingUserGlobal.org_billing_id = org_billing_id;

          const newOtp = randomInt(100000, 1000000).toString();
          const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

          existingUserGlobal.otp = newOtp;
          existingUserGlobal.otp_expiry = otpExpiry;

          await this.dataSource
            .getRepository(RegisterUserLogin)
            .save(existingUserGlobal);
          await this.syncPendingTenantUserDetails(existingUserGlobal, {
            firstName,
            lastName,
            phoneNumber,
            businessEmail: normalizedEmail,
          });

          return {
            statusCode: 200,
            message: 'OTP resent. Please check your email for verification.',
            data: {
              userId: existingUserGlobal.user_id,
            },
          };
        } else {
          return {
            statusCode: 200,
            message: 'Email already verified. Please log in.',
            data: {
              redirectToLogin: true,
              userId: existingUserGlobal.user_id,
            },
          };
        }
      }

      // ❌ CASE 2: New Org + Existing Email → Reject
      // ⚠️ CASE 2: New Org + Existing Email → Allow update only if not verified
      if (!existingOrg && existingUserGlobal) {
        if (existingUserGlobal.verified && existingUserGlobal.passwordSet) {
          // Already verified → Reject
          throw new BadRequestException({
            statusCode: 400,
            message:
              'You already started registration with this email. Your details were updated and a new OTP has been sent to continue verification.',
          });
        } else {
          // Not verified → Update existing record and resend OTP
          existingUserGlobal.first_name = firstName;
          existingUserGlobal.last_name = lastName;
          existingUserGlobal.phone_number = phoneNumber;
          existingUserGlobal.org_billing_id = org_billing_id;

          const newOtp = randomInt(100000, 1000000).toString();
          const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

          existingUserGlobal.otp = newOtp;
          existingUserGlobal.otp_expiry = otpExpiry;
          await this.dataSource
            .getRepository(RegisterUserLogin)
            .save(existingUserGlobal);
          await this.syncPendingTenantUserDetails(existingUserGlobal, {
            firstName,
            lastName,
            phoneNumber,
            businessEmail: normalizedEmail,
          });

          return {
            statusCode: 200,
            message:
              'Email exists but not yet verified. User details updated. OTP resent for verification.',
            data: {
              userId: existingUserGlobal.user_id,
            },
          };
        }
      }

      // ❌ CASE 3: Existing Org + New Email → Block tenant takeover on public signup
      if (existingOrg && !existingUserGlobal) {
        throw new BadRequestException(
          'Could not create the organization. Try a different name.',
        );
      }

      // ✅ CASE 4: New Org + New Email → Create org and user
      if (!existingOrg && !existingUserGlobal) {
        const organization = this.dataSource
          .getRepository(RegisterOrganization)
          .create({
            organization_name: companyName,
            organization_schema_name: schemaName,
            industry_type_id: industryId,
          });

        const savedOrg = await this.dataSource
          .getRepository(RegisterOrganization)
          .save(organization);

        const otp = randomInt(100000, 1000000).toString();
        const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

        const user = this.dataSource.getRepository(RegisterUserLogin).create({
          organization: savedOrg,
          first_name: firstName,
          last_name: lastName,
          business_email: normalizedEmail,
          phone_number: phoneNumber,
          otp,
          otp_expiry: otpExpiry,
          is_primary_user: 'Y',
          passwordReset: 'Y',
          org_billing_id,
        });

        const savedUser = await this.dataSource
          .getRepository(RegisterUserLogin)
          .save(user);

        // await this.mailService.sendEmail(
        //   normalizedEmail,
        //   'OTP for NORBIK Account Verification',
        //   await renderEmail(
        //     EmailTemplate.LOGIN_VERIFICATION,
        //     {
        //       name: `${firstName} ${lastName}`,
        //       otp,
        //       email: normalizedEmail,
        //     },
        //     this.mailConfigService,
        //   ),
        // );


        return {
          statusCode: 200,
          message:
            'Organization created successfully. Verify the OTP sent to the email.',
          data: {
            schema: schemaName,
            userId: savedUser.user_id,
          },
        };
      }

      throw new BadRequestException({
        statusCode: 400,
        message: 'Unexpected registration condition encountered.',
      });
    } catch (error) {
      console.error('Error creating organization:', error);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          statusCode: 500,
          message: 'Internal server error.',
          details: safeErrorMessage(error),
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * NA-2852: the OTP countdown comes from the server. The pages used to start
   * a fixed 5-minute timer on every page load, so a refresh made the user wait
   * the full 5 minutes again. They now ask how long the CURRENT OTP is still
   * valid (stored otp_expiry), and resend is allowed only once it has expired.
   */
  private otpSecondsLeft(otpExpiry: Date | string | null | undefined): number {
    if (!otpExpiry) return 0;
    const ms = new Date(otpExpiry).getTime() - Date.now();
    return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  /**
   * Keep the tenant user profile in step with a pending registration update.
   * Some registration paths may already have provisioned the tenant schema
   * before OTP verification, so updating only register_user_login can leave
   * login/session data showing the previous signup details.
   */
  private async syncPendingTenantUserDetails(
    user: RegisterUserLogin,
    details: {
      firstName: string;
      lastName: string;
      phoneNumber?: string;
      businessEmail: string;
    },
  ): Promise<void> {
    const schemaName = user.organization?.organization_schema_name;
    if (!schemaName || !/^[a-z0-9_]+$/i.test(schemaName)) return;

    const tenantUserTable = `org_${schemaName}.users`;
    const [table] = await this.dataSource.query(
      'SELECT to_regclass($1) AS table_name',
      [tenantUserTable],
    );
    if (!table?.table_name) return;

    await this.dataSource.query(
      `UPDATE "org_${schemaName}".users
       SET first_name = $1,
           last_name = $2,
           phone_number = COALESCE($3, phone_number),
           users_business_email = $4
       WHERE register_user_login_id = $5`,
      [
        details.firstName,
        details.lastName,
        details.phoneNumber ?? null,
        details.businessEmail,
        user.user_id,
      ],
    );
  }

  async getOtpStatus(userId: number): Promise<any> {
    if (!userId) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'User ID is required.',
      });
    }
    const user = await this.dataSource
      .getRepository(RegisterUserLogin)
      .findOne({ where: { user_id: Number(userId) } });
    if (!user) {
      throw new NotFoundException({ statusCode: 404, message: 'User not found.' });
    }
    const seconds_left = this.otpSecondsLeft(user.otp_expiry);
    return {
      status: 200,
      // never expose the OTP itself — only when it stops being valid
      expires_at: seconds_left > 0 ? user.otp_expiry : null,
      seconds_left,
      can_resend: seconds_left === 0,
    };
  }

  async resendOtp(resendOtpDto: ResendOtpDto, context: any): Promise<any> {
    try {
      const { userId, required_for } = resendOtpDto;

      if (!userId) {
        throw new BadRequestException({
          statusCode: 400,
          message: 'User ID is required.',
        });
      }

      // Validate if the user exists
      const userRepo = this.dataSource.getRepository(RegisterUserLogin);
      const user = await userRepo.findOne({ where: { user_id: userId } });

      if (!user) {
        throw new NotFoundException({
          statusCode: 404,
          message: 'User not found.',
        });
      }

      // The current OTP is still valid → no new one yet (server-side rule; a
      // page refresh or a direct API call cannot skip the wait).
      const secondsLeft = this.otpSecondsLeft(user.otp_expiry);
      if (secondsLeft > 0) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: `Your current OTP is still valid. You can request a new one in ${secondsLeft} seconds.`,
            seconds_left: secondsLeft,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      // Generate a new OTP and set the expiry time
      const newOtp = randomInt(100000, 1000000).toString();
      const otpExpiry = new Date();
      otpExpiry.setMinutes(otpExpiry.getMinutes() + 5); // OTP expires in 5 minutes

      // Update user record with the new OTP and expiry
      user.otp = newOtp;
      user.otp_expiry = otpExpiry;

      try {
        await userRepo.save(user);
      } catch (error) {
        throw new InternalServerErrorException({
          statusCode: 500,
          message: 'Failed to update OTP in database.',
          error: safeErrorMessage(error),
        });
      }

      const fullname = `${user.first_name} ${user.last_name}`;

      // Forgot-password resend: send the SAME "Verify OTP" notification
      // template (event 1) that POST /auth/forgot-password sends, not the
      // separate PASSWORD_RESET mail layout.
      if (required_for === 'Password Reset') {
        if (!user.business_email) {
          throw new BadRequestException({
            statusCode: 400,
            message: 'No business email is configured for this account.',
          });
        }
        const FORGOT_PASSWORD_EVENT_ID = 1;
        try {
          await this.notificationHelper.triggerEventNotification({
            eventId: FORGOT_PASSWORD_EVENT_ID,
            contextData: {
              updatedUser: {
                first_name: user.first_name,
                last_name: user.last_name,
                otp: newOtp,
                otp_code: newOtp,
                user_otp: newOtp,
                redirection_link: '',
              },
            },
            recipients: [
              {
                recipient_type: 'user',
                recipient_id: String(user.user_id),
                recipient_email: user.business_email,
                recipient_contact: (user as any).phone_number,
              },
            ],
            meta: { trace_id: `FORGOT_PASSWORD_RESEND_${user.user_id}` },
          });
        } catch (error) {
          throw new InternalServerErrorException({
            statusCode: 500,
            message: 'Failed to send OTP email.',
            error: safeErrorMessage(error),
          });
        }

        return {
          status: 200,
          message: 'New OTP sent successfully.',
          expires_at: otpExpiry,
          seconds_left: this.otpSecondsLeft(otpExpiry),
        };
      }

      const emailSubject =
        required_for === 'Password Reset'
          ? 'OTP for Reset Password'
          : required_for === '2Auth OTP Resend'
            ? 'OTP for Login Verification'
            : 'OTP for NORBIK Account Verification';

      const emailTemplate =
        required_for === 'Password Reset'
          ? EmailTemplate.PASSWORD_RESET
          : required_for === '2Auth OTP Resend'
            ? EmailTemplate.AUTH_LOGIN_VERIFICATION
            : EmailTemplate.LOGIN_VERIFICATION;

      try {
        await this.mailService.sendEmail(
          user.business_email,
          emailSubject,
          await renderEmail(
            emailTemplate,
            { name: fullname, otp: newOtp },
            this.mailConfigService, // Ensure correct mail config
          ),
        );
      } catch (error) {
        throw new InternalServerErrorException({
          statusCode: 500,
          message: 'Failed to send OTP email.',
          error: safeErrorMessage(error),
        });
      }

      return {
        status: 200,
        message: 'New OTP sent successfully.',
        expires_at: otpExpiry,
        seconds_left: this.otpSecondsLeft(otpExpiry),
      };
    } catch (error) {
      throw error instanceof HttpException
        ? error
        : new InternalServerErrorException({
          statusCode: 500,
          message: 'An unexpected error occurred.',
          error: safeErrorMessage(error),
        });
    }
  }


  /**
   * Billing confirmed the OTP: creates the account of its organization. Safe to
   * repeat, because Billing calls again when it did not get the first answer.
   */
  async verifyBillingOrganization(orgBillingId: number): Promise<any> {
    const billingId = Number(orgBillingId);
    const user =
      Number.isInteger(billingId) && billingId > 0
        ? await this.dataSource.getRepository(RegisterUserLogin).findOne({
            where: { org_billing_id: billingId, is_primary_user: 'Y' },
            order: { user_id: 'ASC' },
          })
        : null;
    if (!user) {
      throw new NotFoundException({
        statusCode: 404,
        message: 'No registration found for this Billing organization.',
      });
    }
    if (user.verified) {
      return { statusCode: 200, message: 'Your account is already set up.' };
    }
    return this.verifyOtp(user.user_id);
  }

  async verifyOtp(userId: number): Promise<any> {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Invalid or missing userId.',
      });
    }

    const userRepo = this.dataSource.getRepository(RegisterUserLogin);

    const user = await userRepo.findOne({
      where: { user_id: numericUserId, verified: false },
      relations: ['organization'],
    });

    if (!user) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'No user found or already verified!',
        details: { userId: numericUserId },
      });
    }

    if (!user.org_billing_id) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'User is not linked to Billing.',
      });
    }


    // Step 2: Delegate full schema creation & user verification to OrganizationSchemaManager
    const schemaManager = new OrganizationSchemaManager(
      this.dataSource,
      this.httpService,
      this.notificationHelper,
    );

    await schemaManager.createOrganizationSchemaAndTables(user);

    return {
      statusCode: 200,
      message:
        'Your account setup is complete. Please check your email for login credentials and proceed to sign in.',
    };
  }
  
  

  

  

  /**
   * Sends an onboarding email with login credentials
   * @param email User's email
   * @param password User's password
   */



  async createCustomerOrganization(
    createOrganizationDto: CreateOrganizationDto,
    context: any,
  ): Promise<any> {
    const {
      companyName,
      firstName,
      lastName,
      businessEmail,
      phoneNumber,
      industryId,
      org_billing_id

    } = createOrganizationDto;

    // Validate required fields
    if (
      !companyName ||
      !firstName ||
      !lastName ||
      !businessEmail ||
      !phoneNumber ||
      !industryId
    ) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Validation failed: Missing required fields.',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(businessEmail)) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Invalid email format.',
      });
    }

    // Keep the address exactly as registered (dots and +tags included): it is
    // where OTP and password e-mails are sent. Only case is folded.
    const normalizedEmail = businessEmail.trim().toLowerCase();


    try {
      // 🔍 Check for existing email globally (across all orgs)
      const existingUserGlobal = await this.dataSource
        .getRepository(RegisterUserLogin)
        .findOne({
          where: { business_email: normalizedEmail },
          relations: ['organization'],
        });

      const schemaName = this.deriveSchemaName(companyName);

      // 🔍 Check for existing organization name (case-insensitive) or schema collision
      const existingOrg = await this.findExistingOrganization(
        companyName,
        schemaName,
      );

      // ✅ CASE 1: Existing Org + Existing Email
      if (
        existingOrg &&
        existingUserGlobal &&
        existingUserGlobal.organization.organization_id ===
          existingOrg.organization_id
      ) {
        if (!existingUserGlobal.verified || !existingUserGlobal.passwordSet) {
          // Replace details left by an abandoned OTP signup with the details
          // from this registration attempt before issuing its new OTP.
          existingUserGlobal.first_name = firstName;
          existingUserGlobal.last_name = lastName;
          existingUserGlobal.phone_number = phoneNumber;

          const newOtp = randomInt(100000, 1000000).toString();
          const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

          existingUserGlobal.otp = newOtp;
          existingUserGlobal.otp_expiry = otpExpiry;
          existingUserGlobal.org_billing_id = org_billing_id;
          await this.dataSource
            .getRepository(RegisterUserLogin)
            .save(existingUserGlobal);
          await this.syncPendingTenantUserDetails(existingUserGlobal, {
            firstName,
            lastName,
            phoneNumber,
            businessEmail: normalizedEmail,
          });

          // await this.mailService.sendEmail(
          //   normalizedEmail,
          //   'OTP for NORBIK Account Verification',
          //   await renderEmail(
          //     EmailTemplate.LOGIN_VERIFICATION,
          //     {
          //       name: `${firstName} ${lastName}`,
          //       otp: newOtp,
          //       email: normalizedEmail,
          //     },
          //     this.mailConfigService,
          //   ),
          // );

          return {
            statusCode: 200,
            message: 'OTP resent. Please check your email for verification.',
            data: {
              userId: existingUserGlobal.user_id,
            },
          };
        } else {
          return {
            statusCode: 200,
            message: 'Email already verified. Please log in.',
            data: {
              redirectToLogin: true,
              userId: existingUserGlobal.user_id,
            },
          };
        }
      }

      // ❌ CASE 2: New Org + Existing Email → Reject
      // ⚠️ CASE 2: New Org + Existing Email → Allow update only if not verified
      if (!existingOrg && existingUserGlobal) {
        if (existingUserGlobal.verified && existingUserGlobal.passwordSet) {
          // Already verified → Reject
          throw new BadRequestException({
            statusCode: 400,
            message:
              'You already started registration with this email. Your details were updated and a new OTP has been sent to continue verification.',
          });
        } else {
          // Not verified → Update existing record and resend OTP
          existingUserGlobal.first_name = firstName;
          existingUserGlobal.last_name = lastName;
          existingUserGlobal.phone_number = phoneNumber;
          existingUserGlobal.org_billing_id = org_billing_id;
          const newOtp = randomInt(100000, 1000000).toString();
          const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

          existingUserGlobal.otp = newOtp;
          existingUserGlobal.otp_expiry = otpExpiry;

          await this.dataSource
            .getRepository(RegisterUserLogin)
            .save(existingUserGlobal);
          await this.syncPendingTenantUserDetails(existingUserGlobal, {
            firstName,
            lastName,
            phoneNumber,
            businessEmail: normalizedEmail,
          });

          // await this.mailService.sendEmail(
          //   normalizedEmail,
          //   'OTP for NORBIK Account Verification',
          //   await renderEmail(
          //     EmailTemplate.LOGIN_VERIFICATION,
          //     {
          //       name: `${firstName} ${lastName}`,
          //       otp: newOtp,
          //       email: normalizedEmail,
          //     },
          //     this.mailConfigService,
          //   ),
          // );

          return {
            statusCode: 200,
            message:
              'Email exists but not yet verified. User details updated. OTP resent for verification.',
            data: {
              userId: existingUserGlobal.user_id,
            },
          };
        }
      }

      // ❌ CASE 3: Existing Org + New Email → Block tenant takeover on public signup
      if (existingOrg && !existingUserGlobal) {
        throw new BadRequestException(
          'Could not create the organization. Try a different name.',
        );
      }

      // ✅ CASE 4: New Org + New Email → Create org and user
      if (!existingOrg && !existingUserGlobal) {
        const organization = this.dataSource
          .getRepository(RegisterOrganization)
          .create({
            organization_name: companyName,
            organization_schema_name: schemaName,
            industry_type_id: industryId,
          });

        const savedOrg = await this.dataSource
          .getRepository(RegisterOrganization)
          .save(organization);

        const otp = randomInt(100000, 1000000).toString();
        const otpExpiry = new Date(new Date().getTime() + 5 * 60 * 1000);

        const user = this.dataSource.getRepository(RegisterUserLogin).create({
          organization: savedOrg,
          organization_id: savedOrg.organization_id,
          first_name: firstName,
          last_name: lastName,
          business_email: normalizedEmail,
          phone_number: phoneNumber,
          otp,
          otp_expiry: otpExpiry,
          is_primary_user: 'Y',
          passwordReset: 'Y',
          org_billing_id,
          username: normalizedEmail,
          is_active: 1,
          is_deleted: 0,
        });

        const savedUser = await this.dataSource
          .getRepository(RegisterUserLogin)
          .save(user);

        // await this.mailService.sendEmail(
        //   normalizedEmail,
        //   'OTP for NORBIK Account Verification',
        //   await renderEmail(
        //     EmailTemplate.LOGIN_VERIFICATION,
        //     {
        //       name: `${firstName} ${lastName}`,
        //       otp,
        //       email: normalizedEmail,
        //     },
        //     this.mailConfigService,
        //   ),
        // );
        // await this.createOrganizationSchemaAndTables(savedUser);
        const schemaManager = new OrganizationSchemaManager(
          this.dataSource,
          this.httpService,
          this.notificationHelper,
        );

        // Call the method
        await schemaManager.createOrganizationSchemaAndTables(user);
        return {
          statusCode: 200,
          message:
            'Organization created successfully. Verify the OTP sent to the email.',
          data: {
            schema: schemaName,
            userId: savedUser.user_id,
          },
        };
      }

      throw new BadRequestException({
        statusCode: 400,
        message: 'Unexpected registration condition encountered.',
      });
    } catch (error) {
      console.error('Error creating organization:', error);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          statusCode: 500,
          message: 'Internal server error.',
          details: safeErrorMessage(error),
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }


  async storeOrgLimitationsInAssetDB(
    orgId: number,
    billingOrgId: number,
    limitations: any[],
  ): Promise<void> {
    try {
      const repo = this.dataSource.getRepository(AssetLimitation);

      // 🧹 Clean up existing limitations
      await repo.delete({ orgId });

      // 🧩 Format and map limitations
      const formatted = limitations.map((l) => ({
        orgId,
        billingOrgId,
        planId: l.plan_id ?? null,
        featureId: l.feature_id,
        mappingId: l.mapping_id ?? null,
        overrideValue: l.override_value ?? null,
        defaultValue: l.default_value ?? null,
        isActive: true,
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        currentUsage: l.feature_id === userLimitFeatureId() ? '1' : '0',

      }));

      await repo.save(formatted);
    } catch (error) {
      console.error('❌ Failed to store limitations:', error);
      throw error;
    }
  }

  async getByBillingOrgId(billingOrgId: number) {
  // 1️⃣ Find organization_id using billing org id
  const user = await this.registerUserLoginRepo.findOne({
    where: {
      org_billing_id: billingOrgId,
      is_deleted: 0,
    },
    relations: ['organization'],
  });

  if (!user) {
    throw new NotFoundException(
      `No organization found for billingOrgId ${billingOrgId}`,
    );
  }

  const orgId = user.organization_id;

  // 2️⃣ Fetch limitations OR usage (based on your need)
  const limitations = await this.assetLimitRepo.find({
    where: {
      orgId: orgId,
      isDeleted: false,
    },
  });

  return {
    billingOrgId,
    orgId,
    limitations,
  };
}

  async updateAssetLimitations(
    billingOrgId: number,
    limitations: {
      feature_id: number;
      plan_id: number;
      mapping_id?: number;
      override_value: string;
      default_value?: string;
      is_active?: boolean;
      is_deleted?: boolean;
    }[],
  ) {
    const updated: AssetLimitation[] = [];

    for (const limit of limitations) {
      // 🔹 Find existing record by billing_org_id + plan_id + feature_id
      let existing = await this.assetLimitRepo.findOne({
        where: {
          billingOrgId,
          planId: limit.plan_id,
          featureId: limit.feature_id,
          isDeleted: false,
        },
      });

      if (!existing) {
        // 🔹 Create new limitation if not found
        const newLimitation = this.assetLimitRepo.create({
          billingOrgId,
          planId: limit.plan_id,
          featureId: limit.feature_id,
          mappingId: limit.mapping_id ?? null,
          overrideValue: limit.override_value,
          defaultValue: limit.default_value ?? null,
          isActive: limit.is_active ?? true,
          isDeleted: limit.is_deleted ?? false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const saved = await this.assetLimitRepo.save(newLimitation);
        updated.push(saved);
      } else {
        // 🔹 Update existing limitation
        existing.overrideValue = limit.override_value;
        existing.defaultValue = limit.default_value ?? existing.defaultValue;
        existing.isActive = limit.is_active ?? existing.isActive;
        existing.isDeleted = limit.is_deleted ?? existing.isDeleted;
        existing.updatedAt = new Date();

        const saved = await this.assetLimitRepo.save(existing);
        updated.push(saved);
      }
    }

    return updated;
  }


  async getRestrictionByFeatureId(orgId: number, featureId: number) {
    try {
      const repo = this.assetLimitRepo; // Injected via TypeORM
      const restriction = await repo.findOne({
        where: {
          orgId,
          featureId,
          isDeleted: false,
          isActive: true,
        },
      });

      return restriction;
    } catch (error) {
      console.error('❌ Error in getRestrictionByFeatureId:', error);
      throw new Error('Failed to fetch restriction by feature');
    }
  }


  async updateUsageCount(
    orgId: number,
    featureId: number,
    currentValue: string,
  ) {
    // 🔹 Find existing limitation
    const existing = await this.assetLimitRepo.findOne({
      where: { orgId, featureId, isDeleted: false },
    });

    if (!existing) {
      throw new NotFoundException(
        `Limitation not found for orgId ${orgId} and featureId ${featureId}`,
      );
    }

    let newUsageValue = 0;
    const oldUsage = Number(existing.currentUsage) || 0;

    if (currentValue.startsWith('increment')) {
      const parts = currentValue.split(':');
      const incrementBy = parts[1] ? parseInt(parts[1], 10) || 1 : 1;
      newUsageValue = oldUsage + incrementBy;
    } else if (currentValue.startsWith('decrement')) {
      const parts = currentValue.split(':');
      const decrementBy = parts[1] ? parseInt(parts[1], 10) || 1 : 1;
      newUsageValue = Math.max(0, oldUsage - decrementBy);
    } else if (!isNaN(Number(currentValue))) {
      newUsageValue = Number(currentValue);
    } else {
      // fallback for text values like "enabled", "true", etc.
      newUsageValue = currentValue as any;
    }

    existing.currentUsage = String(newUsageValue);
    existing.updatedAt = new Date();

    const saved = await this.assetLimitRepo.save(existing);

    return {
      orgId,
      featureId,
      currentUsage: saved.currentUsage,
      updatedAt: saved.updatedAt,
      billingOrgId: saved.billingOrgId,
    };
  }


}
