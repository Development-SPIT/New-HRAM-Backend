import { Global, Module } from '@nestjs/common';
import { DropdownCacheService } from './dropdown-cache.service';
import { RequestContextModule } from '../context/request-context.module';

/**
 * Global so any service can inject DropdownCacheService without re-importing
 * (mirrors RedisModule). RedisService is already provided globally; we import
 * RequestContextModule so the cache can read the current tenant schema.
 */
@Global()
@Module({
  imports: [RequestContextModule],
  providers: [DropdownCacheService],
  exports: [DropdownCacheService],
})
export class DropdownCacheModule {}
