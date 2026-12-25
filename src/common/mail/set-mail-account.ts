import * as dotenv from 'dotenv';
dotenv.config();
import * as nodemailer from 'nodemailer';
import { createInterface } from 'readline';
import { Writable } from 'stream';
import { DataSource } from 'typeorm';
import { buildDbSsl } from '../config/db-ssl';
import { MailConfig } from './entities/email-config.entity';

/**
 * Stores the e-mail account of HRMS with an encrypted password.
 * Usage, after a build: npm run set-mail-account
 */

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const prompt = createInterface({
  input: process.stdin,
  output,
  terminal: Boolean(process.stdin.isTTY),
});
const lines = prompt[Symbol.asyncIterator]();

async function ask(label: string, fallback?: string, secret = false): Promise<string> {
  for (;;) {
    process.stdout.write(fallback ? `${label} [${fallback}]: ` : `${label}: `);
    hidden = secret;
    const { value, done } = await lines.next();
    hidden = false;
    if (secret) process.stdout.write('\n');
    if (done) throw new Error('Stopped, nothing was saved.');
    // Spaces at the ends of a password can be intended.
    const answer = secret ? value : value.trim();
    if (answer || fallback !== undefined) return answer || fallback;
  }
}

async function main() {
  const smtpHost = await ask('Mail server');
  const smtpPort = Number(await ask('Port', '587'));
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error('The port must be a number from 1 to 65535.');
  }
  // 465 starts encrypted, every other port switches to encryption (STARTTLS).
  const useSSL = smtpPort === 465;
  const smtpUsername = await ask('User name');
  const smtpPassword = await ask('Password (not shown)', undefined, true);
  const smtpFromEmail = await ask('Sender address', smtpUsername);
  const smtpFromName = await ask('Sender name', 'Norbik HRMS');
  const smtpReplyMail = await ask('Reply address', smtpFromEmail);

  console.log('Signing in to the mail server...');
  await nodemailer
    .createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: useSSL,
      requireTLS: !useSSL,
      auth: { user: smtpUsername, pass: smtpPassword },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
    .verify();

  const db = await new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    username: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    ssl: buildDbSsl(),
    entities: [MailConfig],
  }).initialize();
  try {
    await db.transaction(async (manager) => {
      await manager.update(MailConfig, { isActive: 1 }, { isActive: 0 });
      await manager.save(
        manager.create(MailConfig, {
          smtpHost,
          smtpPort,
          smtpUsername,
          smtpPassword,
          smtpFromEmail,
          smtpFromName,
          smtpReplyMail,
          useSSL,
          useTLS: !useSSL,
          isActive: 1,
        }),
      );
    });
  } finally {
    await db.destroy();
  }
  console.log('Saved. Restart the HRMS backend to use this account.');
}

main()
  .catch((error) => {
    console.error(`Not saved: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => prompt.close());
