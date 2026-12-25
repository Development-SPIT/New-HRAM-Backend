import * as dotenv from 'dotenv';
dotenv.config();
import { assertSecurityEnv } from './common/config/security-env.check';
assertSecurityEnv();
import { applyConsoleRedaction } from './common/logging/console-redact';
applyConsoleRedaction();
import { applyConsoleLogLevel } from './common/logging/console-level';
applyConsoleLogLevel(); // optional: CONSOLE_LOG_LEVEL=warn|error mutes console noise (default: unchanged)

import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import * as express from 'express';
import helmet from 'helmet';
import { join } from 'path';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { createBodyParsers } from './common/http/body-limits';
import { hideSecrets } from './common/http/hide-secrets';
import { allowedOrigins, originCheckMiddleware } from './common/http/origin-check';
import { TrimTitlesPipe } from './common/http/trim-titles-pipe';
import { createGlobalValidationPipe } from './common/http/validation-pipe';
import { cookieNamespaceMiddleware } from './common/session/cookie-namespace';
import { sessionBindingMiddleware } from './common/session/session-binding';
import { uploadsAccessMiddleware } from './common/session/uploads-access-guard';
import { uploadsStaticHeaders } from './common/upload/uploads-static-headers';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.getHttpAdapter().getInstance().set('json replacer', hideSecrets);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false,
    }),
  );

  // Behind nginx: trust X-Forwarded-* from loopback (same-VM nginx) or explicit TRUST_PROXY.
  if (process.env.TRUST_PROXY !== 'false') {
    const trustProxy =
      process.env.TRUST_PROXY && process.env.TRUST_PROXY !== 'true'
        ? process.env.TRUST_PROXY
        : 'loopback';
    app.getHttpAdapter().getInstance().set('trust proxy', trustProxy);
  }

  // Before validation, so length and required checks see the trimmed value.
  app.useGlobalPipes(new TrimTitlesPipe());
  const globalValidationPipe = createGlobalValidationPipe();
  if (globalValidationPipe) {
    app.useGlobalPipes(globalValidationPipe);
  }

  app.useGlobalFilters(new AllExceptionsFilter());

  // `credentials: true` is what allows the browser to send the HttpOnly auth
  // cookies cross-origin. It only works against an explicit origin allow-list
  // (never `*`), so CORS_ORIGINS must list every frontend host per environment.
  if (process.env.NODE_ENV === 'production' && !(process.env.CORS_ORIGINS ?? '').trim()) {
    throw new Error(
      'CORS_ORIGINS must be set in production — credentialed CORS cannot use a wildcard origin.',
    );
  }

  app.enableCors({
    origin: allowedOrigins(),
    methods: 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    allowedHeaders: 'Content-Type, Authorization, X-API-KEY, x-branch-access, x-session-fp',
    credentials: true,
    exposedHeaders: ['Content-Disposition', 'Retry-After'],
  });

  app.use(
    express.static(join(process.cwd(), 'public'), {
      index: false,
    }),
  );

  // Session hardening — order matters:
  //   1. cookieNamespaceMiddleware: `nh_jwtToken` → `jwtToken`; drops auth
  //      cookies of other apps on the same host (Asset, Billing).
  //   2. originCheckMiddleware: other websites cannot change data with the
  //      visitor's session cookies.
  //   3. sessionBindingMiddleware: identity cookies must match the signed
  //      access token, otherwise they are stripped from the request.
  //   4. cookie-parser then parses the cleaned header.
  app.use(cookieNamespaceMiddleware());
  app.use(originCheckMiddleware());
  app.use(sessionBindingMiddleware());

  // Only signed-in users of the same organization can read an uploaded file.
  // Must run after the session middlewares above: it relies on their result.
  app.use('/uploads', uploadsAccessMiddleware());
  app.use(
    '/uploads',
    express.static(join(process.cwd(), 'uploads'), {
      index: false,
      fallthrough: true,
      // nosniff always; any SVG/HTML on disk is sent as a locked-down download.
      setHeaders: uploadsStaticHeaders,
    }),
  );

  app.use(cookieParser());

  // 2mb for most routes, 20mb only for bulk/import routes (see common/http/body-limits.ts).
  app.use(createBodyParsers());

  // Swagger is off unless ENABLE_SWAGGER=true, and never allowed in production.
  if (process.env.ENABLE_SWAGGER === 'true') {
    const config = new DocumentBuilder()
      .setTitle('Norbik HRMS API')
      .setDescription('API documentation for the Norbik HRMS backend')
      .setVersion('0.0.1')
      .addBearerAuth()
      .addApiKey(
        {
          type: 'apiKey',
          name: 'X-API-KEY',
          in: 'header',
        },
        'X-API-KEY',
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);

    Object.values(document.paths).forEach((pathItem: any) => {
      Object.values(pathItem).forEach((operation: any) => {
        if (operation && typeof operation === 'object' && 'responses' in operation) {
          operation.security = [
            {
              'X-API-KEY': [],
              bearer: [], // must match the default name from addBearerAuth()
            },
          ];
        }
      });
    });

    SwaggerModule.setup('api-docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  // HOST=127.0.0.1 in production: only nginx on the same VM can reach the API.
  // Port 8014 keeps HRMS apart from Asset (8013) and Billing (8012).
  const port = Number(process.env.PORT ?? 8014);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(`Norbik HRMS API listening on http://${host}:${port}`);
}
bootstrap();
