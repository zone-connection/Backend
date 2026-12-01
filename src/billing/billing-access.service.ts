import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingNotificationKind,
  BillingPaymentStatus,
  SubscriptionFinancialStatus,
  SubscriptionHistoryEvent,
  SubscriptionOperationalStatus,
  TenantAccessMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingNotifyService } from './billing-notify.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 6 * 60 * 60 * 1000;
const TOLERANCE_DAYS = 5;

@Injectable()
export class BillingAccessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingAccessService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notify: BillingNotifyService,
  ) {}

  onModuleInit() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  enforcesAccess(): boolean {
    return this.config.get<string>('BILLING_ENFORCE_ACCESS') === 'true';
  }

  private async tick() {
    try {
      await this.markOverdue();
      await this.closeEndedCancellations();
      if (this.enforcesAccess()) await this.blockAfterTolerance();
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'erro';
      this.logger.warn(`Verificação de billing: ${detail}`);
    }
  }

  private async markOverdue() {
    const now = new Date();
    const payments = await this.prisma.payment.findMany({
      where: {
        status: { in: [BillingPaymentStatus.pendente, BillingPaymentStatus.recusado] },
        dueDate: { lt: now },
      },
      include: { subscription: true },
      take: 100,
    });
    for (const payment of payments) {
      if (payment.subscription.financialStatus === SubscriptionFinancialStatus.em_dia) {
        await this.prisma.subscription.update({
          where: { id: payment.subscriptionId },
          data: { financialStatus: SubscriptionFinancialStatus.em_atraso },
        });
      }
      const blockedAt = new Date(payment.dueDate.getTime() + TOLERANCE_DAYS * DAY_MS);
      const kind = now >= blockedAt ? 'bloqueio' : 'atraso';
      await this.notify.once({
        dedupeKey: `${kind}:${payment.id}`,
        kind: kind === 'bloqueio' ? BillingNotificationKind.bloqueio : BillingNotificationKind.atraso,
        tenantId: payment.tenantId,
        subscriptionId: payment.subscriptionId,
        paymentId: payment.id,
        to: payment.subscription.payerEmail,
        subject: kind === 'bloqueio' ? 'Acesso sujeito a bloqueio por atraso' : 'Cobrança da Zone Connection em atraso',
        text: [
          'Olá,',
          '',
          kind === 'bloqueio'
            ? 'A tolerância de 5 dias desta cobrança terminou e o pagamento segue pendente.'
            : 'Há uma cobrança da Zone Connection em atraso. O acesso segue liberado durante a tolerância de 5 dias.',
          `Competência: ${payment.competence}`,
          '',
          'Se o pagamento já foi feito, aguarde a confirmação ou fale com a Zone Connection.',
        ].join('\n'),
      });
    }
  }

  private async closeEndedCancellations() {
    const now = new Date();
    const rows = await this.prisma.subscription.findMany({
      where: {
        cancelAtPeriodEnd: true,
        currentPeriodEnd: { lt: now },
        operationalStatus: { not: SubscriptionOperationalStatus.cancelada },
      },
      take: 50,
    });
    for (const row of rows) {
      await this.prisma.subscription.update({
        where: { id: row.id },
        data: {
          operationalStatus: SubscriptionOperationalStatus.cancelada,
          financialStatus: SubscriptionFinancialStatus.cancelado,
        },
      });
      await this.prisma.subscriptionHistory.create({
        data: {
          tenantId: row.tenantId,
          subscriptionId: row.id,
          eventType: SubscriptionHistoryEvent.cancelada,
          reason: 'Período pago encerrado.',
        },
      });
    }
  }

  private async blockAfterTolerance() {
    const limit = new Date(Date.now() - TOLERANCE_DAYS * DAY_MS);
    const payments = await this.prisma.payment.findMany({
      where: {
        status: { in: [BillingPaymentStatus.pendente, BillingPaymentStatus.recusado] },
        dueDate: { lt: limit },
        subscription: { operationalStatus: { in: ['pendente', 'ativa'] } },
      },
      select: { tenantId: true, subscriptionId: true },
      take: 100,
    });
    for (const payment of payments) {
      const current = await this.prisma.tenantAccess.findUnique({ where: { tenantId: payment.tenantId } });
      if (
        current?.mode === TenantAccessMode.liberado_manualmente &&
        current.manualReleaseUntil &&
        current.manualReleaseUntil > new Date()
      ) {
        continue;
      }
      if (current?.mode === TenantAccessMode.bloqueado_inadimplencia) continue;
      await this.prisma.tenantAccess.upsert({
        where: { tenantId: payment.tenantId },
        create: {
          tenantId: payment.tenantId,
          mode: TenantAccessMode.bloqueado_inadimplencia,
          blockedAt: new Date(),
        },
        update: {
          mode: TenantAccessMode.bloqueado_inadimplencia,
          blockedAt: current?.blockedAt ?? new Date(),
        },
      });
      await this.prisma.subscriptionHistory.create({
        data: {
          tenantId: payment.tenantId,
          subscriptionId: payment.subscriptionId,
          eventType: SubscriptionHistoryEvent.bloqueio_inadimplencia,
          reason: 'Tolerância de 5 dias encerrada sem pagamento aprovado.',
        },
      });
    }
  }
}
