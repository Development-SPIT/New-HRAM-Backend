import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { InvitationCronController } from './cronjob.controller';
import { InvitationCronService } from './cronjob.service';

@Module({
  imports: [
    forwardRef(() => AuthModule),
    TypeOrmModule.forFeature([RegisterUserLogin]),
  ],
  providers: [InvitationCronService],
  controllers: [InvitationCronController],
})
export class InvitationCronModule {}
