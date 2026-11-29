import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BillingCurrency,
  BillingNotificationKind,
  BillingPaymentMethodKind,
  BillingPaymentProvider,
  BillingPaymentStatus,
  Prisma,
  Role,
  SubscriptionFinancialStatus,
  SubscriptionHistoryEvent,
  SubscriptionOperationalStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PLATFORM_TENANT_ID } from '../common/utils/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { addMonthsOnAnchor, competenceOf, parseBillingDate } from './billing.dates';
import { BillingNotifyService } from './billing-notify.service';
import { MercadoPagoClient } from './mercadopago.client';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CreateSubscriptionPlanDto } from './dto/create-subscription-plan.dto';
import { RegisterManualPaymentDto } from './dto/register-manual-payment.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';
import { UpdateSubscriptionPlanDto } from './dto/update-subscription-plan.dto';

const OPEN_STATUSES: SubscriptionOperationalStatus[] = [
  SubscriptionOperationalStatus.pendente,
  SubscriptionOperationalStatus.ativa,
  SubscriptionOperationalStatus.pausada,
];

function money(value: Prisma.Decimal | number | string): string {
  return new Prisma.Decimal(value).toFixed(2);
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mercadoPago: MercadoPagoClient,
    private readonly notify: BillingNotifyService,
  ) {}

  listPlans(requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    return this.prisma.subscriptionPlan.findMany({ orderBy: { name: 'asc' } }).then((rows) =>
      rows.map((row) => ({ ...row, defaultAmount: money(row.defaultAmount) })),
    );
  }

  async createPlan(dto: CreateSubscriptionPlanDto, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    const row = await this.prisma.subscriptionPlan.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() ?? '',
        defaultAmount: new Prisma.Decimal(dto.defaultAmount),
        currency: BillingCurrency.BRL,
        intervalMonths: dto.intervalMonths ?? 1,
        active: dto.active ?? true,
        tenantPlano: dto.tenantPlano ?? null,
      },
    });
    return { ...row, defaultAmount: money(row.defaultAmount) };
  }

  async updatePlan(id: string, dto: UpdateSubscriptionPlanDto, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    await this.findPlan(id);
    const row = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        defaultAmount:
          dto.defaultAmount === undefined ? undefined : new Prisma.Decimal(dto.defaultAmount),
        intervalMonths: dto.intervalMonths,
        active: dto.active,
        tenantPlano: dto.tenantPlano,
      },
    });
    return { ...row, defaultAmount: money(row.defaultAmount) };
  }

  listSubscriptions(requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    return this.prisma.subscription
      .findMany({
        where: { tenantId: { not: PLATFORM_TENANT_ID } },
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          plan: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
      .then((rows) => rows.map((row) => this.mapSubscription(row)));
  }

  async findSubscription(id: string, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    const row = await this.prisma.subscription.findUnique({
      where: { id },
      include: {
        tenant: { select: { id: true, name: true, slug: true } },
        plan: { select: { id: true, name: true } },
        payments: { orderBy: { dueDate: 'asc' } },
        histories: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!row || row.tenantId === PLATFORM_TENANT_ID) {
      throw new NotFoundException('Assinatura não encontrada.');
    }
    return {
      ...this.mapSubscription(row),
      payments: row.payments.map((payment) => this.mapPayment(payment)),
      histories: row.histories,
    };
  }

  async createSubscription(dto: CreateSubscriptionDto, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    const card = dto.paymentMethod === BillingPaymentMethodKind.cartao;
    if (card) {
      this.assertCardDueInFuture(dto.firstDueDate);
      if (!this.mercadoPago.configured()) {
        throw new ServiceUnavailableException(
          'MERCADOPAGO_ACCESS_TOKEN não está configurado no backend.',
        );
      }
    }
    await this.ensureTenant(dto.tenantId);
    if (dto.planId) await this.findPlan(dto.planId);
    if (dto.platformContratoId) await this.ensureContrato(dto.platformContratoId, dto.tenantId);

    const dueDate = parseBillingDate(dto.firstDueDate);
    const competence = competenceOf(dueDate);

    const created = await this.prisma.$transaction(async (tx) => {
        const open = await tx.subscription.findFirst({
          where: { tenantId: dto.tenantId, operationalStatus: { in: OPEN_STATUSES } },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException('Esta imobiliária já possui uma assinatura em aberto.');
        }

        const subscription = await tx.subscription.create({
          data: {
            tenantId: dto.tenantId,
            planId: dto.planId ?? null,
            platformContratoId: dto.platformContratoId ?? null,
            amount: new Prisma.Decimal(dto.amount),
            currency: BillingCurrency.BRL,
            billingAnchorDay: dto.billingAnchorDay,
            nextDueDate: dueDate,
            operationalStatus: SubscriptionOperationalStatus.pendente,
            financialStatus: SubscriptionFinancialStatus.pendente,
            externalReference: randomUUID(),
            payerEmail: dto.payerEmail.trim().toLowerCase(),
          },
        });

        const payment = await tx.payment.create({
          data: {
            subscriptionId: subscription.id,
            tenantId: dto.tenantId,
            competence,
            amount: subscription.amount,
            currency: BillingCurrency.BRL,
            dueDate,
            status: BillingPaymentStatus.pendente,
            paymentProvider: card
              ? BillingPaymentProvider.mercadopago
              : BillingPaymentProvider.manual,
            paymentMethod: dto.paymentMethod,
            externalReference: randomUUID(),
          },
        });

        await tx.subscriptionHistory.create({
          data: {
            tenantId: dto.tenantId,
            subscriptionId: subscription.id,
            actorUserId: requester.id,
            eventType: SubscriptionHistoryEvent.assinatura_criada,
            metadata: {
              amount: money(subscription.amount),
              competence,
              paymentId: payment.id,
            },
          },
        });

        return subscription;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    const initPoint = card ? await this.openCardCheckout(created.id) : null;
    return { ...this.mapSubscription(created), initPoint };
  }

  async updateSubscription(id: string, dto: UpdateSubscriptionDto, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    const current = await this.findOpenOrFail(id);
    if (dto.planId) await this.findPlan(dto.planId);
    if (dto.platformContratoId) await this.ensureContrato(dto.platformContratoId, current.tenantId);

    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.subscription.update({
        where: { id },
        data: {
          planId: dto.planId,
          platformContratoId: dto.platformContratoId,
          amount: dto.amount === undefined ? undefined : new Prisma.Decimal(dto.amount),
          billingAnchorDay: dto.billingAnchorDay,
          payerEmail: dto.payerEmail?.trim().toLowerCase(),
        },
      });

      if (dto.amount !== undefined) {
        await tx.payment.updateMany({
          where: {
            subscriptionId: id,
            status: { in: [BillingPaymentStatus.pendente, BillingPaymentStatus.recusado] },
          },
          data: { amount: new Prisma.Decimal(dto.amount) },
        });
        await tx.subscriptionHistory.create({
          data: {
            tenantId: current.tenantId,
            subscriptionId: id,
            actorUserId: requester.id,
            eventType: SubscriptionHistoryEvent.valor_alterado,
            metadata: { from: money(current.amount), to: money(dto.amount) },
          },
        });
      }

      if (dto.billingAnchorDay !== undefined && dto.billingAnchorDay !== current.billingAnchorDay) {
        await tx.subscriptionHistory.create({
          data: {
            tenantId: current.tenantId,
            subscriptionId: id,
            actorUserId: requester.id,
            eventType: SubscriptionHistoryEvent.vencimento_alterado,
            metadata: { from: current.billingAnchorDay, to: dto.billingAnchorDay },
          },
        });
      }

      return updated;
    });

    return this.mapSubscription(row);
  }

  async registerManualPayment(
    subscriptionId: string,
    paymentId: string,
    dto: RegisterManualPaymentDto,
    requester: AuthenticatedUser,
  ) {
    this.assertSuperAdmin(requester);
    const subscription = await this.findOpenOrFail(subscriptionId);
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, subscriptionId },
    });
    if (!payment) throw new NotFoundException('Cobrança não encontrada.');
    if (payment.paymentProvider !== BillingPaymentProvider.manual) {
      throw new BadRequestException('Esta cobrança não é um lançamento manual.');
    }
    if (payment.paymentMethod === BillingPaymentMethodKind.cartao) {
      throw new BadRequestException('Pagamento de cartão não é baixado manualmente.');
    }
    if (
      payment.status !== BillingPaymentStatus.pendente &&
      payment.status !== BillingPaymentStatus.recusado
    ) {
      throw new BadRequestException('Esta cobrança não está em aberto.');
    }

    const paidAt = dto.paidAt ? parseBillingDate(dto.paidAt) : new Date();
    const periodEnd = addMonthsOnAnchor(payment.dueDate, subscription.billingAnchorDay, 1);

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.payment.update({
        where: { id: payment.id },
        data: { status: BillingPaymentStatus.aprovado, paidAt },
      });

      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          operationalStatus:
            subscription.operationalStatus === SubscriptionOperationalStatus.pausada
              ? SubscriptionOperationalStatus.pausada
              : SubscriptionOperationalStatus.ativa,
          financialStatus: SubscriptionFinancialStatus.em_dia,
          startedAt: subscription.startedAt ?? paidAt,
          currentPeriodStart: payment.dueDate,
          currentPeriodEnd: periodEnd,
          nextDueDate: subscription.cancelAtPeriodEnd ? subscription.nextDueDate : periodEnd,
        },
      });

      if (
        !subscription.cancelAtPeriodEnd &&
        subscription.operationalStatus !== SubscriptionOperationalStatus.pausada
      ) {
        await tx.payment.create({
          data: {
            subscriptionId: subscription.id,
            tenantId: subscription.tenantId,
            competence: competenceOf(periodEnd),
            amount: subscription.amount,
            currency: BillingCurrency.BRL,
            dueDate: periodEnd,
            status: BillingPaymentStatus.pendente,
            paymentProvider: BillingPaymentProvider.manual,
            paymentMethod: payment.paymentMethod,
            externalReference: randomUUID(),
          },
        });
      }

      await tx.subscriptionHistory.create({
        data: {
          tenantId: subscription.tenantId,
          subscriptionId: subscription.id,
          actorUserId: requester.id,
          eventType: SubscriptionHistoryEvent.pagamento_aprovado,
          metadata: { paymentId: payment.id, competence: payment.competence },
        },
      });

      return saved;
    });

    return this.mapPayment(updated);
  }

  private async findPlan(id: string) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plano não encontrado.');
    return plan;
  }

  private async findOpenOrFail(id: string) {
    const row = await this.prisma.subscription.findUnique({ where: { id } });
    if (!row || row.tenantId === PLATFORM_TENANT_ID) {
      throw new NotFoundException('Assinatura não encontrada.');
    }
    if (row.operationalStatus === SubscriptionOperationalStatus.cancelada) {
      throw new BadRequestException('Assinatura cancelada não pode ser alterada.');
    }
    return row;
  }

  private async ensureTenant(tenantId: string) {
    if (tenantId === PLATFORM_TENANT_ID) {
      throw new BadRequestException('O tenant interno da plataforma não recebe assinatura.');
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundException('Imobiliária não encontrada.');
  }

  private async ensureContrato(contratoId: string, tenantId: string) {
    const contrato = await this.prisma.platformContrato.findUnique({
      where: { id: contratoId },
      select: { tenantId: true },
    });
    if (!contrato || contrato.tenantId !== tenantId) {
      throw new BadRequestException('Contrato não pertence a esta imobiliária.');
    }
  }

  private mapSubscription<T extends { amount: Prisma.Decimal }>(row: T) {
    return { ...row, amount: money(row.amount) };
  }

  private mapPayment<T extends { amount: Prisma.Decimal }>(row: T) {
    return { ...row, amount: money(row.amount) };
  }

  async openCardCheckout(subscriptionId: string, requester?: AuthenticatedUser) {
    if (requester) this.assertSuperAdmin(requester);
    const subscription = await this.findOpenOrFail(subscriptionId);
    if (subscription.mpPreapprovalId) {
      const current = await this.mercadoPago.getPreapproval(subscription.mpPreapprovalId);
      return { initPoint: current.init_point ?? null, preapprovalId: current.id, status: current.status };
    }
    const due = subscription.nextDueDate;
    if (!due) throw new BadRequestException('A assinatura não tem data de vencimento.');
    const end = new Date(due);
    end.setUTCFullYear(end.getUTCFullYear() + 2);
    const created = await this.mercadoPago.createPreapproval({
      reason: 'Assinatura Zone Connection',
      external_reference: subscription.externalReference,
      payer_email: subscription.payerEmail,
      back_url: this.backUrl(),
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        start_date: due.toISOString(),
        end_date: end.toISOString(),
        transaction_amount: Number(subscription.amount),
        currency_id: 'BRL',
      },
      notification_url: this.configWebhookUrl(),
    });
    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { mpPreapprovalId: created.id },
    });
    if (created.init_point) {
      await this.notify.once({
        dedupeKey: `link:${subscription.id}:${created.id}`,
        kind: BillingNotificationKind.link_cartao,
        tenantId: subscription.tenantId,
        subscriptionId: subscription.id,
        to: subscription.payerEmail,
        subject: 'Autorize o cartão da assinatura Zone Connection',
        text: `Acesse o checkout seguro do Mercado Pago para autorizar a mensalidade: ${created.init_point}`,
      });
    }
    return { initPoint: created.init_point ?? null, preapprovalId: created.id, status: created.status };
  }

  /**
   * Aplica o estado consultado na API do Mercado Pago. Não usa o corpo do webhook como prova.
   * A primeira cobrança continua pendente até essa confirmação.
   */
  async applyGatewayCharge(input: {
    preapprovalId: string;
    authorizedPaymentId: string;
    paymentId: string | null;
    approved: boolean;
    debitDate: Date | null;
    failureReason: string;
  }) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { mpPreapprovalId: input.preapprovalId },
    });
    if (!subscription) return;
    const when = input.debitDate ?? subscription.nextDueDate ?? new Date();
    const competence = competenceOf(when);
    const existing = await this.prisma.payment.findUnique({
      where: { subscriptionId_competence: { subscriptionId: subscription.id, competence } },
    });
    if (existing?.status === BillingPaymentStatus.aprovado && existing.mpPaymentId === input.paymentId) {
      return;
    }
    if (!input.approved) {
      const payment = existing
        ? await this.prisma.payment.update({
            where: { id: existing.id },
            data: {
              status: BillingPaymentStatus.recusado,
              attemptCount: { increment: 1 },
              lastFailureReason: input.failureReason,
              mpAuthorizedPaymentId: input.authorizedPaymentId,
              mpPaymentId: input.paymentId,
            },
          })
        : await this.prisma.payment.create({
            data: {
              subscriptionId: subscription.id,
              tenantId: subscription.tenantId,
              competence,
              amount: subscription.amount,
              currency: BillingCurrency.BRL,
              dueDate: when,
              status: BillingPaymentStatus.recusado,
              paymentProvider: BillingPaymentProvider.mercadopago,
              paymentMethod: BillingPaymentMethodKind.cartao,
              attemptCount: 1,
              lastFailureReason: input.failureReason,
              mpAuthorizedPaymentId: input.authorizedPaymentId,
              mpPaymentId: input.paymentId,
              externalReference: randomUUID(),
            },
          });
      await this.prisma.subscription.update({
        where: { id: subscription.id },
        data: { financialStatus: SubscriptionFinancialStatus.em_atraso },
      });
      await this.prisma.subscriptionHistory.create({
        data: {
          tenantId: subscription.tenantId,
          subscriptionId: subscription.id,
          eventType: SubscriptionHistoryEvent.pagamento_recusado,
          metadata: { paymentId: payment.id, competence },
        },
      });
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.payment.update({
          where: { id: existing.id },
          data: {
            status: BillingPaymentStatus.aprovado,
            paidAt: new Date(),
            mpAuthorizedPaymentId: input.authorizedPaymentId,
            mpPaymentId: input.paymentId,
          },
        });
      } else {
        await tx.payment.create({
          data: {
            subscriptionId: subscription.id,
            tenantId: subscription.tenantId,
            competence,
            amount: subscription.amount,
            currency: BillingCurrency.BRL,
            dueDate: when,
            status: BillingPaymentStatus.aprovado,
            paidAt: new Date(),
            paymentProvider: BillingPaymentProvider.mercadopago,
            paymentMethod: BillingPaymentMethodKind.cartao,
            mpAuthorizedPaymentId: input.authorizedPaymentId,
            mpPaymentId: input.paymentId,
            externalReference: randomUUID(),
          },
        });
      }
      const periodEnd = addMonthsOnAnchor(when, subscription.billingAnchorDay, 1);
      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          operationalStatus: SubscriptionOperationalStatus.ativa,
          financialStatus: SubscriptionFinancialStatus.em_dia,
          startedAt: subscription.startedAt ?? new Date(),
          currentPeriodStart: when,
          currentPeriodEnd: periodEnd,
          nextDueDate: periodEnd,
        },
      });
      await tx.tenantAccess.updateMany({
        where: { tenantId: subscription.tenantId, mode: 'liberado_manualmente' },
        data: { mode: 'liberado', manualReleaseUntil: new Date() },
      });
      await tx.subscriptionHistory.create({
        data: {
          tenantId: subscription.tenantId,
          subscriptionId: subscription.id,
          eventType: SubscriptionHistoryEvent.pagamento_aprovado,
          metadata: { competence, mpPaymentId: input.paymentId },
        },
      });
    });
    await this.notify.once({
      dedupeKey: `aprovado:${input.authorizedPaymentId}`,
      kind: BillingNotificationKind.regularizacao,
      tenantId: subscription.tenantId,
      subscriptionId: subscription.id,
      to: subscription.payerEmail,
      subject: 'Pagamento da Zone Connection confirmado',
      text: `O pagamento da competência ${competence} foi confirmado. O acesso segue regular.`,
    });
  }

  async cancelAtPeriodEnd(id: string, requester: AuthenticatedUser) {
    this.assertSuperAdmin(requester);
    const subscription = await this.findOpenOrFail(id);
    if (subscription.mpPreapprovalId) {
      await this.mercadoPago.updatePreapproval(subscription.mpPreapprovalId, { status: 'cancelled' });
    }
    const noPaidPeriod = !subscription.currentPeriodEnd;
    const row = await this.prisma.subscription.update({
      where: { id },
      data: noPaidPeriod
        ? {
            operationalStatus: SubscriptionOperationalStatus.cancelada,
            financialStatus: SubscriptionFinancialStatus.cancelado,
            canceledAt: new Date(),
            cancelAtPeriodEnd: false,
          }
        : { cancelAtPeriodEnd: true, canceledAt: new Date() },
    });
    await this.prisma.subscriptionHistory.create({
      data: {
        tenantId: subscription.tenantId,
        subscriptionId: id,
        actorUserId: requester.id,
        eventType: noPaidPeriod
          ? SubscriptionHistoryEvent.cancelada
          : SubscriptionHistoryEvent.cancelamento_agendado,
      },
    });
    return this.mapSubscription(row);
  }

  async releaseAccess(
    tenantId: string,
    input: { reason: string; until: Date },
    requester: AuthenticatedUser,
  ) {
    this.assertSuperAdmin(requester);
    await this.ensureTenant(tenantId);
    if (!input.reason.trim()) throw new BadRequestException('Informe o motivo da liberação.');
    if (input.until.getTime() <= Date.now()) {
      throw new BadRequestException('A liberação precisa de uma data futura.');
    }
    const row = await this.prisma.tenantAccess.upsert({
      where: { tenantId },
      create: {
        tenantId,
        mode: 'liberado_manualmente',
        manualReleaseByUserId: requester.id,
        manualReleaseAt: new Date(),
        manualReleaseReason: input.reason.trim(),
        manualReleaseUntil: input.until,
      },
      update: {
        mode: 'liberado_manualmente',
        manualReleaseByUserId: requester.id,
        manualReleaseAt: new Date(),
        manualReleaseReason: input.reason.trim(),
        manualReleaseUntil: input.until,
      },
    });
    await this.prisma.subscriptionHistory.create({
      data: {
        tenantId,
        actorUserId: requester.id,
        eventType: SubscriptionHistoryEvent.liberacao_manual,
        reason: input.reason.trim(),
        metadata: { until: input.until.toISOString() },
      },
    });
    return row;
  }

  private assertCardDueInFuture(iso: string) {
    const due = parseBillingDate(iso);
    const tomorrow = new Date();
    tomorrow.setUTCHours(12, 0, 0, 0);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    if (due.getTime() < tomorrow.getTime() - 12 * 60 * 60 * 1000) {
      throw new BadRequestException(
        'No cartão, o primeiro vencimento precisa ser uma data futura. O Mercado Pago cobra a partir de start_date.',
      );
    }
  }

  private backUrl(): string {
    const httpsOrigin = (process.env.FRONTEND_URL ?? '')
      .split(',')
      .map((item) => item.trim())
      .find((item) => item.startsWith('https://'));
    return httpsOrigin ?? 'https://www.zoneconnection.com.br';
  }

  private configWebhookUrl(): string | undefined {
    const url = process.env.MERCADOPAGO_WEBHOOK_URL?.trim();
    if (!url || !url.startsWith('https://')) return undefined;
    return url;
  }

  private assertSuperAdmin(requester: AuthenticatedUser) {
    if (requester.role !== Role.super_admin) {
      throw new ForbiddenException('Billing da plataforma é exclusivo do super admin.');
    }
  }
}
