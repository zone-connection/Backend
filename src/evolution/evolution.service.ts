import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import QRCode from 'qrcode';
import {
  Prisma,
  WhatsappConnectionStatus,
  WhatsappNotificationStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { EvolutionApiClient, EvolutionApiError } from './evolution-api.client';
import {
  MAX_WHATSAPP_ATTEMPTS,
  NOVO_LEAD_NOTIFICATION,
  agendaLembreteJanela,
  agendaLembreteWhatsApp,
  AGENDA_LEMBRETE_AGORA,
  isAgendaLembrete,
  digitsOnly,
  whatsappDestination,
  instanceNameForUser,
  leadWhatsappMessage,
  mapEvolutionState,
  parseEvolutionWebhook,
  phoneFromJid,
  readConnectionState,
  readQrBase64,
  readQrCode,
} from './evolution.messages';

const RETRY_MS = [20_000, 60_000, 180_000];

type PublicConnection = {
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  phoneNumber: string | null;
  notificationsEnabled: boolean;
  connectedAt: string | null;
  lastConnectionCheck: string | null;
  qrCode: string | null;
};

@Injectable()
export class EvolutionService implements OnModuleInit {
  private readonly logger = new Logger(EvolutionService.name);
  private readonly qrByUser = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: EvolutionApiClient,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    void this.resumePending().catch((error: unknown) => {
      this.logger.warn(
        `Avisos pendentes não retomados: ${error instanceof Error ? error.message : 'erro'}`,
      );
    });
  }

  async mine(user: AuthenticatedUser): Promise<PublicConnection> {
    this.assertTenantUser(user);
    const row = await this.prisma.whatsappConnection.findUnique({
      where: { userId: user.id },
    });
    if (!row || row.tenantId !== user.tenantId) {
      return this.empty();
    }
    return this.toPublic(row, this.qrByUser.get(user.id) ?? null);
  }

  async senderStatus(): Promise<PublicConnection> {
    const instanceName = this.notifyInstanceName();
    if (!this.api.configured()) return { ...this.empty(), status: 'disconnected' };
    try {
      const state = readConnectionState(await this.api.connectionState(instanceName));
      const status = state ? mapEvolutionState(state) : 'disconnected';
      return { ...this.empty(), status };
    } catch {
      return { ...this.empty(), status: 'disconnected' };
    }
  }

  async connectSender(user: AuthenticatedUser): Promise<PublicConnection> {
    this.assertTenantUser(user);
    this.assertConfigured();
    const instanceName = this.notifyInstanceName();
    await this.api.logout(instanceName).catch(() => undefined);
    await this.api.deleteInstance(instanceName).catch(() => undefined);
    try {
      await this.api.createInstance(instanceName, this.webhookUrl());
    } catch (error) {
      if (!this.alreadyExists(error)) throw this.asHttp(error);
    }
    const qr = await this.waitForQr(instanceName);
    return {
      status: 'connecting',
      phoneNumber: null,
      notificationsEnabled: true,
      connectedAt: null,
      lastConnectionCheck: null,
      qrCode: qr,
    };
  }

  async connect(user: AuthenticatedUser): Promise<PublicConnection> {
    this.assertTenantUser(user);
    this.assertConfigured();
    const instanceName = instanceNameForUser(user.id);
    const existing = await this.prisma.whatsappConnection.findUnique({
      where: { userId: user.id },
    });
    if (existing && existing.tenantId !== user.tenantId) {
      throw new BadRequestException('Esta conta não pode usar essa conexão.');
    }
    const row = existing
      ? await this.prisma.whatsappConnection.update({
          where: { id: existing.id },
          data: {
            connectionStatus: WhatsappConnectionStatus.connecting,
            lastConnectionCheck: new Date(),
          },
        })
      : await this.prisma.whatsappConnection.create({
          data: {
            tenantId: user.tenantId as string,
            userId: user.id,
            instanceName,
            connectionStatus: WhatsappConnectionStatus.connecting,
            lastConnectionCheck: new Date(),
          },
        });
    try {
      await this.api.createInstance(row.instanceName, this.webhookUrl());
    } catch (error) {
      if (!this.alreadyExists(error)) throw this.asHttp(error);
    }
    const qrPayload = await this.api.connect(row.instanceName);
    const qr = readQrBase64(qrPayload);
    if (qr) this.qrByUser.set(user.id, qr);
    return this.toPublic(row, qr);
  }

  async disconnect(user: AuthenticatedUser): Promise<PublicConnection> {
    this.assertTenantUser(user);
    const row = await this.own(user);
    if (!row) return this.empty();
    this.qrByUser.delete(user.id);
    try {
      await this.api.logout(row.instanceName);
    } catch (error) {
      this.logger.warn(
        `Logout Evolution user=${user.id}: ${error instanceof Error ? error.message : 'erro'}`,
      );
    }
    const updated = await this.prisma.whatsappConnection.update({
      where: { id: row.id },
      data: {
        connectionStatus: WhatsappConnectionStatus.disconnected,
        disconnectedAt: new Date(),
        lastConnectionCheck: new Date(),
      },
    });
    return this.toPublic(updated, null);
  }

  async setNotifications(user: AuthenticatedUser, enabled: boolean): Promise<PublicConnection> {
    this.assertTenantUser(user);
    const row = await this.own(user);
    if (!row) {
      const created = await this.prisma.whatsappConnection.create({
        data: {
          tenantId: user.tenantId as string,
          userId: user.id,
          instanceName: instanceNameForUser(user.id),
          notificationsEnabled: enabled,
        },
      });
      return this.toPublic(created, null);
    }
    const updated = await this.prisma.whatsappConnection.update({
      where: { id: row.id },
      data: { notificationsEnabled: enabled },
    });
    return this.toPublic(updated, this.qrByUser.get(user.id) ?? null);
  }

  async refresh(user: AuthenticatedUser): Promise<PublicConnection> {
    this.assertTenantUser(user);
    const row = await this.own(user);
    if (!row) return this.empty();
    if (!this.api.configured()) return this.toPublic(row, this.qrByUser.get(user.id) ?? null);
    try {
      const payload = await this.api.connectionState(row.instanceName);
      const state = readConnectionState(payload);
      const status = state
        ? this.persistStatus(mapEvolutionState(state))
        : row.connectionStatus;
      const phone = phoneFromJid(
        payload && typeof payload === 'object'
          ? (payload as Record<string, unknown>).wuid
          : null,
      );
      const updated = await this.prisma.whatsappConnection.update({
        where: { id: row.id },
        data: {
          connectionStatus: status,
          lastConnectionCheck: new Date(),
          ...(phone ? { phoneNumber: phone } : {}),
          ...(status === WhatsappConnectionStatus.connected && !row.connectedAt
            ? { connectedAt: new Date() }
            : {}),
        },
      });
      if (status === WhatsappConnectionStatus.connected) this.qrByUser.delete(user.id);
      return this.toPublic(updated, this.qrByUser.get(user.id) ?? null);
    } catch (error) {
      this.logger.warn(
        `Estado Evolution user=${user.id}: ${error instanceof Error ? error.message : 'erro'}`,
      );
      return this.toPublic(row, this.qrByUser.get(user.id) ?? null);
    }
  }

  async team(user: AuthenticatedUser) {
    this.assertTenantUser(user);
    const rows = await this.prisma.whatsappConnection.findMany({
      where: { tenantId: user.tenantId as string },
      select: {
        userId: true,
        phoneNumber: true,
        connectionStatus: true,
        notificationsEnabled: true,
        connectedAt: true,
        user: { select: { name: true, role: true } },
      },
      orderBy: { user: { name: 'asc' } },
    });
    return rows.map((row) => ({
      userId: row.userId,
      name: row.user.name,
      role: row.user.role,
      status: row.connectionStatus,
      phoneNumber: row.phoneNumber,
      notificationsEnabled: row.notificationsEnabled,
      connectedAt: row.connectedAt?.toISOString() ?? null,
    }));
  }

  async applyWebhook(body: unknown): Promise<void> {
    const update = parseEvolutionWebhook(body);
    if (!update) return;
    const row = await this.prisma.whatsappConnection.findUnique({
      where: { instanceName: update.instanceName },
    });
    if (!row) return;
    await this.prisma.whatsappConnection.update({
      where: { id: row.id },
      data: {
        ...(update.status ? { connectionStatus: this.persistStatus(update.status) } : {}),
        ...(update.phoneNumber ? { phoneNumber: update.phoneNumber } : {}),
        lastConnectionCheck: new Date(),
        ...(update.status === 'connected' ? { connectedAt: row.connectedAt ?? new Date() } : {}),
        ...(update.status === 'disconnected' ? { disconnectedAt: new Date() } : {}),
      },
    });
    if (update.status === 'connected') this.qrByUser.delete(row.userId);
  }

  async enqueueNewLead(params: { tenantId: string; userId: string; leadId: string }): Promise<void> {
    try {
      const created = await this.prisma.whatsappNotification.create({
        data: {
          tenantId: params.tenantId,
          userId: params.userId,
          leadId: params.leadId,
          notificationType: NOVO_LEAD_NOTIFICATION,
          status: WhatsappNotificationStatus.pending,
        },
        select: { id: true },
      });
      void this.deliver(created.id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      this.logger.warn(
        `Fila WhatsApp não gravada lead=${params.leadId}: ${
          error instanceof Error ? error.message : 'erro'
        }`,
      );
    }
  }

  /** Lembrete de agenda (1 dia, 2 horas ou 1 hora). Um envio por usuário e janela. */
  async enqueueAgendaLembrete(params: {
    tenantId: string;
    userId: string;
    agendamentoId: string;
    leadId?: string | null;
    notificationType: string;
  }): Promise<void> {
    if (!isAgendaLembrete(params.notificationType)) return;
    try {
      const existing = await this.prisma.whatsappNotification.findFirst({
        where: {
          tenantId: params.tenantId,
          userId: params.userId,
          agendamentoId: params.agendamentoId,
          notificationType: params.notificationType,
        },
        select: { id: true },
      });
      if (existing) return;
      const created = await this.prisma.whatsappNotification.create({
        data: {
          tenantId: params.tenantId,
          userId: params.userId,
          leadId: params.leadId ?? null,
          agendamentoId: params.agendamentoId,
          notificationType: params.notificationType,
          status: WhatsappNotificationStatus.pending,
        },
        select: { id: true },
      });
      void this.deliver(created.id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      this.logger.warn(
        `Fila WhatsApp não gravada agenda=${params.agendamentoId}: ${
          error instanceof Error ? error.message : 'erro'
        }`,
      );
    }
  }

  private async deliver(id: string): Promise<void> {
    const row = await this.prisma.whatsappNotification.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, role: true, whatsapp: true, phone: true } },
        lead: { select: { nome: true, interesse: true, origem: true, tenantId: true } },
        agendamento: {
          select: {
            titulo: true,
            startsAt: true,
            status: true,
            tenantId: true,
            lead: { select: { nome: true } },
          },
        },
      },
    });
    if (!row || row.status === WhatsappNotificationStatus.sent) return;
    const agenda = isAgendaLembrete(row.notificationType);
    if (agenda) {
      if (
        !row.agendamento ||
        row.agendamento.tenantId !== row.tenantId ||
        row.agendamento.status !== 'agendado' ||
        (row.notificationType === AGENDA_LEMBRETE_AGORA
          ? Date.now() - row.agendamento.startsAt.getTime() > 15 * 60 * 1000
          : row.agendamento.startsAt.getTime() <= Date.now())
      ) {
        await this.finish(row.id, WhatsappNotificationStatus.skipped, 'Compromisso indisponível.');
        return;
      }
    } else if (!row.lead || row.lead.tenantId !== row.tenantId) {
      await this.finish(row.id, WhatsappNotificationStatus.skipped, 'Lead de outra imobiliária.');
      return;
    }
    const connection = await this.prisma.whatsappConnection.findUnique({
      where: { userId: row.userId },
    });
    const sender = this.notifyInstanceName();
    const profileWhatsapp = whatsappDestination(row.user.whatsapp ?? '');
    const hasProfileWhatsapp = profileWhatsapp.length >= 12;
    // Lead recebido vai só para o WhatsApp do perfil. O QR da conexão não substitui esse cadastro.
    if (!agenda && !hasProfileWhatsapp) {
      this.logger.warn(`WhatsApp ignorado user=${row.userId}: WhatsApp do perfil não cadastrado.`);
      await this.finish(row.id, WhatsappNotificationStatus.skipped, 'WhatsApp do perfil não cadastrado.');
      return;
    }
    if (
      agenda &&
      connection &&
      connection.tenantId === row.tenantId &&
      !connection.notificationsEnabled &&
      !hasProfileWhatsapp
    ) {
      await this.finish(row.id, WhatsappNotificationStatus.skipped, 'Avisos desativados.');
      return;
    }
    const fromProfile = [row.user.whatsapp, row.user.phone]
      .map((value) => whatsappDestination(value ?? ''))
      .find((value) => value.length >= 12);
    const phone = !agenda
      ? profileWhatsapp
      : fromProfile ||
        (connection && connection.tenantId === row.tenantId
          ? (await this.ensurePhone(connection)) ?? ''
          : '');
    if (!phone) {
      this.logger.warn(`WhatsApp ignorado user=${row.userId}: corretor sem número de WhatsApp.`);
      await this.finish(row.id, WhatsappNotificationStatus.skipped, 'Corretor sem número de WhatsApp.');
      return;
    }
    const attempt = row.attempts + 1;
    try {
      await this.api.createInstance(sender, this.webhookUrl()).catch((error: unknown) => {
        if (!this.alreadyExists(error)) throw error;
      });
      const text = agenda
        ? agendaLembreteWhatsApp({
            nomeCorretor: row.user.name,
            titulo: row.agendamento!.titulo,
            quando: row.agendamento!.startsAt.toLocaleString('pt-BR', {
              dateStyle: 'short',
              timeStyle: 'short',
              timeZone: 'America/Sao_Paulo',
            }),
            janela: agendaLembreteJanela(row.notificationType),
            envolvidos: row.agendamento!.lead?.nome
              ? `Lead: ${row.agendamento!.lead.nome}`
              : null,
            informativo: row.user.role === 'admin',
          })
        : leadWhatsappMessage({
            nomeCorretor: row.user.name,
            nomeLead: row.lead!.nome,
            interesse: row.lead!.interesse,
            origem: row.lead!.origem,
          });
      await this.api.sendText(sender, phone, text);
      await this.prisma.whatsappNotification.update({
        where: { id: row.id },
        data: {
          status: WhatsappNotificationStatus.sent,
          attempts: attempt,
          sentAt: new Date(),
          errorMessage: null,
        },
      });
    } catch (error) {
      await this.retryOrStop(row.id, row.attempts, error instanceof Error ? error.message : 'Falha no envio.');
    }
  }

  private async resumePending() {
    const rows = await this.prisma.whatsappNotification.findMany({
      where: {
        status: WhatsappNotificationStatus.pending,
        attempts: { lt: MAX_WHATSAPP_ATTEMPTS },
      },
      select: { id: true },
      take: 100,
    });
    for (const row of rows) void this.deliver(row.id);
  }

  private async ensurePhone(connection: {
    id: string;
    instanceName: string;
    phoneNumber: string | null;
  }): Promise<string | null> {
    if (connection.phoneNumber) return connection.phoneNumber;
    try {
      const phone = await this.api.ownerPhone(connection.instanceName);
      if (!phone) {
        this.logger.warn(
          `Número da instância ${connection.instanceName} não veio no fetchInstances.`,
        );
        return null;
      }
      await this.prisma.whatsappConnection.update({
        where: { id: connection.id },
        data: { phoneNumber: phone },
      });
      return phone;
    } catch (error) {
      this.logger.warn(
        `Número da instância ${connection.instanceName} não lido: ${
          error instanceof Error ? error.message : 'erro'
        }`,
      );
      return null;
    }
  }

  private async retryOrStop(id: string, attempts: number, message: string) {
    const next = attempts + 1;
    if (next >= MAX_WHATSAPP_ATTEMPTS) {
      await this.finish(id, WhatsappNotificationStatus.failed, message, next);
      return;
    }
    await this.prisma.whatsappNotification.update({
      where: { id },
      data: {
        status: WhatsappNotificationStatus.pending,
        attempts: next,
        errorMessage: message,
      },
    });
    const wait = RETRY_MS[next - 1] ?? RETRY_MS[RETRY_MS.length - 1];
    setTimeout(() => void this.deliver(id), wait);
  }

  private async finish(
    id: string,
    status: WhatsappNotificationStatus,
    errorMessage: string,
    attempts?: number,
  ) {
    await this.prisma.whatsappNotification.update({
      where: { id },
      data: {
        status,
        errorMessage,
        ...(attempts !== undefined ? { attempts } : {}),
      },
    });
  }

  private async own(user: AuthenticatedUser) {
    const row = await this.prisma.whatsappConnection.findUnique({ where: { userId: user.id } });
    if (!row || row.tenantId !== user.tenantId) return null;
    return row;
  }

  private assertTenantUser(user: AuthenticatedUser) {
    if (!user.tenantId) {
      throw new BadRequestException('Esta conta não pertence a uma imobiliária.');
    }
  }

  private assertConfigured() {
    if (!this.api.configured()) {
      throw new ServiceUnavailableException(
        'A conexão de WhatsApp ainda não está disponível neste servidor.',
      );
    }
  }

  private async waitForQr(instanceName: string): Promise<string | null> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const payload = await this.api.connect(instanceName);
      const image = readQrBase64(payload);
      if (image) return image;
      const code = readQrCode(payload);
      if (code) return QRCode.toDataURL(code);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    this.logger.warn(`Evolution não devolveu QR Code para ${instanceName}.`);
    return null;
  }

  private notifyInstanceName(): string {
    return this.config.get<string>('EVOLUTION_NOTIFY_INSTANCE')?.trim() || 'zone-avisos';
  }

  private webhookUrl(): string | null {
    const raw = this.config.get<string>('EVOLUTION_WEBHOOK_URL')?.trim();
    return raw || null;
  }

  private alreadyExists(error: unknown): boolean {
    return error instanceof EvolutionApiError && (error.status === 403 || error.status === 409);
  }

  private asHttp(error: unknown): ServiceUnavailableException {
    const message = error instanceof Error ? error.message : 'Falha na Evolution API.';
    return new ServiceUnavailableException(message);
  }

  private persistStatus(
    status: 'disconnected' | 'connecting' | 'connected' | 'error',
  ): WhatsappConnectionStatus {
    if (status === 'connected') return WhatsappConnectionStatus.connected;
    if (status === 'connecting') return WhatsappConnectionStatus.connecting;
    if (status === 'error') return WhatsappConnectionStatus.error;
    return WhatsappConnectionStatus.disconnected;
  }

  private empty(): PublicConnection {
    return {
      status: 'disconnected',
      phoneNumber: null,
      notificationsEnabled: true,
      connectedAt: null,
      lastConnectionCheck: null,
      qrCode: null,
    };
  }

  private toPublic(
    row: {
      connectionStatus: WhatsappConnectionStatus;
      phoneNumber: string | null;
      notificationsEnabled: boolean;
      connectedAt: Date | null;
      lastConnectionCheck: Date | null;
    },
    qrCode: string | null,
  ): PublicConnection {
    return {
      status: row.connectionStatus,
      phoneNumber: row.phoneNumber,
      notificationsEnabled: row.notificationsEnabled,
      connectedAt: row.connectedAt?.toISOString() ?? null,
      lastConnectionCheck: row.lastConnectionCheck?.toISOString() ?? null,
      qrCode: row.connectionStatus === WhatsappConnectionStatus.connected ? null : qrCode,
    };
  }
}
