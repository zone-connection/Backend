import { Injectable, Logger } from '@nestjs/common';
import { BillingNotificationKind } from '@prisma/client';
import { isDeliverableEmail, MailerService } from '../mailer/mailer.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BillingNotifyService {
  private readonly logger = new Logger(BillingNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
  ) {}

  async once(input: {
    dedupeKey: string;
    kind: BillingNotificationKind;
    tenantId: string;
    subscriptionId?: string;
    paymentId?: string;
    to: string;
    subject: string;
    text: string;
  }): Promise<void> {
    if (!isDeliverableEmail(input.to)) return;
    const existing = await this.prisma.billingNotification.findUnique({
      where: { dedupeKey: input.dedupeKey },
      select: { id: true },
    });
    if (existing) return;
    try {
      await this.mailer.sendText({ to: input.to, subject: input.subject, text: input.text });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'erro';
      this.logger.warn(`Aviso de billing não enviado: ${detail}`);
      return;
    }
    await this.prisma.billingNotification.create({
      data: {
        dedupeKey: input.dedupeKey,
        kind: input.kind,
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId,
        paymentId: input.paymentId,
        to: input.to.trim().toLowerCase(),
        sentAt: new Date(),
      },
    });
  }
}
