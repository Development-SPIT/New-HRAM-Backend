import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { MailConfigService } from './mail-config.service';

const MAIL_NOT_SENT =
  'The e-mail could not be sent. Please try again later or contact your administrator.';

@Injectable()
export class MailService {
  private transporter: nodemailer.Transporter | null = null;

  constructor(
    private readonly mailConfigService: MailConfigService,
  ) {}

  async initializeTransporter() {
    const mailConfig = await this.mailConfigService.getMailConfig();
    
    if (!mailConfig) {
      console.error('No active e-mail account in mail_config. Run: npm run set-mail-account');
      throw new ServiceUnavailableException(MAIL_NOT_SENT);
    }

    // Create transporter using database configuration
    this.transporter = nodemailer.createTransport({
      host: mailConfig.smtpHost,
      port: mailConfig.smtpPort,
      secure: mailConfig.useSSL, // SSL/TLS
      // Never fall back to plain text when STARTTLS is configured.
      requireTLS: Boolean(mailConfig.useTLS) && !mailConfig.useSSL,
      auth: {
        user: mailConfig.smtpUsername,
        pass: mailConfig.smtpPassword,
      },
      // The user waits for the result; the nodemailer default is two minutes.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  /** Sends one e-mail and throws when it was not accepted by the mail server. */
  async sendEmail(to: string, subject: string, emailHtml: string) {
    if (!this.transporter) {
      await this.initializeTransporter();
    }

    const mailConfig = await this.mailConfigService.getMailConfig();

    if (!mailConfig) {
      throw new ServiceUnavailableException(MAIL_NOT_SENT);
    }

    const mailOptions = {
      from: `"${mailConfig.smtpFromName || 'No Reply'}" <${mailConfig.smtpFromEmail}>`,
      to: to,
      subject: subject,
      html: emailHtml,
    };

    try {
      await this.transporter.sendMail(mailOptions);
      return { success: true, message: 'Email sent successfully!' };
    } catch (error) {
      console.error('Error sending email:', error);
      throw new ServiceUnavailableException(MAIL_NOT_SENT);
    }
  }
}
