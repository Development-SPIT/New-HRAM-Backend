import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../common/redis/redis.service';
import { redactEmail, SecurityLogger } from '../common/logging/security-logger';

const FAIL_WINDOW_SECONDS = 15 * 60; // 15 quiet minutes resets counter
const COOLDOWN_SECONDS = 30;
const LOCK_SECONDS = 15 * 60;
const COOLDOWN_THRESHOLD = 5;
const LOCK_THRESHOLD = 10;

@Injectable()
export class LoginAttemptsService {
  private readonly logger = new Logger(LoginAttemptsService.name);

  constructor(private readonly redis: RedisService) {}

  private normalize(identifier: string): string {
    return (identifier ?? '').trim().toLowerCase();
  }

  private failKey(id: string) {
    return `auth:login:fail:${id}`;
  }

  private cooldownKey(id: string) {
    return `auth:login:cooldown:${id}`;
  }

  private lockKey(id: string) {
    return `auth:login:lock:${id}`;
  }

  async assertNotLocked(identifier: string): Promise<void> {
    const id = this.normalize(identifier);
    if (!id) return;

    const lockTtl = await this.redis.ttl(this.lockKey(id));
    if (lockTtl > 0) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Account temporarily locked due to too many failed attempts. Try again in ${lockTtl} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const cooldownTtl = await this.redis.ttl(this.cooldownKey(id));
    if (cooldownTtl > 0) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Too many attempts, try again in ${cooldownTtl} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(identifier: string): Promise<number> {
    const id = this.normalize(identifier);
    if (!id) return 0;

    const count = await this.redis.incrWithExpiry(this.failKey(id), FAIL_WINDOW_SECONDS);
    if (count === 0) {
      this.logger.warn(`Redis unavailable while recording failed login for ${id}; proceeding without lockout`);
      return 0;
    }

    if (count >= LOCK_THRESHOLD) {
      await this.redis.set(this.lockKey(id), 1, LOCK_SECONDS);
      SecurityLogger.log('hrms-backend', 'AUTH_ACCOUNT_LOCKED', 'warn', {
        identifier: redactEmail(id),
        attempts: count,
        status: 429,
      });
    } else if (count >= COOLDOWN_THRESHOLD) {
      await this.redis.set(this.cooldownKey(id), 1, COOLDOWN_SECONDS);
      SecurityLogger.log('hrms-backend', 'AUTH_LOGIN_FAILED', 'warn', {
        identifier: redactEmail(id),
        attempts: count,
        reason: 'cooldown_triggered',
      });
    } else {
      SecurityLogger.log('hrms-backend', 'AUTH_LOGIN_FAILED', 'info', {
        identifier: redactEmail(id),
        attempts: count,
      });
    }

    return count;
  }

  async clear(identifier: string): Promise<void> {
    const id = this.normalize(identifier);
    if (!id) return;

    await Promise.all([
      this.redis.del(this.failKey(id)),
      this.redis.del(this.cooldownKey(id)),
      this.redis.del(this.lockKey(id)),
    ]);
  }
}
