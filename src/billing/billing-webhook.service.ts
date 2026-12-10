import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingWebhookProvider,
  BillingWebhookStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from './billing.service';
import { MercadoPagoClient } from './mercadopago.client';
import { verifyMercadoPagoSignature } from './mercadopago.signature';

type WebhookBody = {
  action?: string;
  type?: string;
  data?: { id?: string | number };
};

@Injectable()
export class BillingWebhookService {
  private readonly logger = new Logger(BillingWebhookService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly mercadoPago: MercadoPagoClient,
    private readonly billing: BillingService,
  ) {}

  assertSignature(input: { dataId: string; requestId: string | undefined; signatureHeader: string | undefined }) {
    const secret = this.config.get<string>('MERCADOPAGO_WEBHOOK_SECRET')?.trim() ?? '';
    if (!secret) return 'missing_secret' as const;
    return verifyMercadoPagoSignature({ secret, ...input });
  }

  accept(input: { body: WebhookBody; dataId: string; requestId: string }) {
    const notificationId = input.requestId || `${input.body.type ?? 'event'}:${input.dataId}`;
    void this.persistAndProcess(notificationId, input).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'falha';
      this.logger.warn(`Webhook Mercado Pago não processado: ${message}`);
    });
  }

  private async persistAndProcess(
    notificationId: string,
    input: { body: WebhookBody; dataId: string },
  ) {
    const topic = input.body.type ?? input.body.action ?? 'desconhecido';
    try {
      await this.prisma.paymentWebhook.create({
        data: {
          provider: BillingWebhookProvider.mercadopago,
          notificationId,
          topic,
          payload: input.body as Prisma.InputJsonValue,
          status: BillingWebhookStatus.recebido,
        },
      });
    } catch {
      return;
    }

    const dataId = input.dataId;
    if (topic.includes('authorized_payment') || topic === 'subscription_authorized_payment') {
      const resource = await this.mercadoPago.getAuthorizedPayment(dataId);
      const paymentStatus = resource.payment?.status ?? '';
      const approved = paymentStatus === 'approved';
      if (resource.preapproval_id) {
        await this.billing.applyGatewayCharge({
          preapprovalId: resource.preapproval_id,
          authorizedPaymentId: String(resource.id),
          paymentId: resource.payment?.id == null ? null : String(resource.payment.id),
          approved,
          debitDate: resource.debit_date ? new Date(resource.debit_date) : null,
          failureReason: resource.payment?.status_detail ?? paymentStatus,
        });
      }
    }

    await this.prisma.paymentWebhook.updateMany({
      where: { provider: BillingWebhookProvider.mercadopago, notificationId },
      data: { status: BillingWebhookStatus.processado, processedAt: new Date() },
    });
  }
}
