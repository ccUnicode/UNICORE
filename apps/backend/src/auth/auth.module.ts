import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { Member } from '../members/member.entity';
import { MembersModule } from '../members/members.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { AuthTokenService } from './auth-token.service';
import { LoginRateLimitService } from './login-rate-limit.service';
import { PasswordService } from './password.service';

@Module({
  imports: [TypeOrmModule.forFeature([Member]), MembersModule, AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthTokenService,
    LoginRateLimitService,
    PasswordService,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
  ],
})
export class AuthModule {}
