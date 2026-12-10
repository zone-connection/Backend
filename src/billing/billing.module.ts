import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MailerModule } from '../mailer/mailer.module';
import { BillingAccessGuard } from './billing-access.guard';
import { BillingAccessService } from './billing-access.service';
import { BillingController } from './billing.controller';
import { BillingNotifyService } from './billing-notify.service';
import { BillingService } from './billing.service';
import { BillingWebhookController } from './billing-webhook.controller';
import { BillingWebhookService } from './billing-webhook.service';
import { MercadoPagoClient } from './mercadopago.client';

@Module({
  imports: [MailerModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    BillingService,
    BillingWebhookService,
    BillingNotifyService,
    BillingAccessService,
    MercadoPagoClient,
    { provide: APP_GUARD, useClass: BillingAccessGuard },
  ],
  exports: [BillingService],
})
export class BillingModule {}
