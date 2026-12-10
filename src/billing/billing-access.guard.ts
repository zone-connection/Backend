import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { TenantAccessMode } from '@prisma/client';
import type { Request } from 'express';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { BillingAccessService } from './billing-access.service';

@Injectable()
export class BillingAccessGuard implements CanActivate {
  constructor(
    private readonly access: BillingAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.access.enforcesAccess()) return true;
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as AuthenticatedUser | undefined;
    if (!user?.tenantId) return true;
    const path = `${request.originalUrl ?? request.url ?? ''}`;
    if (path.includes('/auth/') || path.includes('/billing/webhooks') || path.includes('/billing/me')) {
      return true;
    }
    const row = await this.prisma.tenantAccess.findUnique({ where: { tenantId: user.tenantId } });
    if (!row) return true;
    if (
      row.mode === TenantAccessMode.liberado_manualmente &&
      row.manualReleaseUntil &&
      row.manualReleaseUntil > new Date()
    ) {
      return true;
    }
    if (
      row.mode === TenantAccessMode.bloqueado_inadimplencia ||
      (row.mode === TenantAccessMode.liberado_manualmente &&
        row.manualReleaseUntil &&
        row.manualReleaseUntil <= new Date())
    ) {
      throw new ForbiddenException(
        'O acesso desta imobiliária está bloqueado por inadimplência. Regularize a cobrança ou fale com a Zone Connection.',
      );
    }
    return true;
  }
}
