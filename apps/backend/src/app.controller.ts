import { Controller, Get, Header, NotFoundException } from '@nestjs/common';
import { Public } from './common/decorators/public.decorator';
import { AppService } from './app.service';
import { isolationTestPage } from './isolation-test-page';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Public()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('__uni2-181')
  @Public()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  getIsolationTest(): string {
    if (
      process.env.VERCEL_ENV !== 'preview' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'uni2-91-preview-general' ||
      !this.hasExpectedTestDatabase('DATABASE_URL', 'ep-billowing-hall-bbkqpue0-pooler.c-15.us-east-1.aws.neon.tech') ||
      !this.hasExpectedTestDatabase('DATABASE_URL_UNPOOLED', 'ep-billowing-hall-bbkqpue0.c-15.us-east-1.aws.neon.tech')
    ) {
      throw new NotFoundException();
    }
    return isolationTestPage;
  }

  private hasExpectedTestDatabase(key: string, hostname: string): boolean {
    try {
      const connection = new URL(process.env[key] ?? '');
      return connection.hostname === hostname && connection.pathname === '/unicore';
    } catch {
      return false;
    }
  }
}
