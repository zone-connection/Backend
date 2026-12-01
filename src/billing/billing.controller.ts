import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { BillingService } from './billing.service';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CreateSubscriptionPlanDto } from './dto/create-subscription-plan.dto';
import { RegisterManualPaymentDto } from './dto/register-manual-payment.dto';
import { ReleaseAccessDto } from './dto/release-access.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';
import { UpdateSubscriptionPlanDto } from './dto/update-subscription-plan.dto';

@Controller('billing')
@UseGuards(RolesGuard)
@Roles(Role.super_admin)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  listPlans(@CurrentUser() user: AuthenticatedUser) {
    return this.billing.listPlans(user);
  }

  @Post('plans')
  createPlan(@Body() dto: CreateSubscriptionPlanDto, @CurrentUser() user: AuthenticatedUser) {
    return this.billing.createPlan(dto, user);
  }

  @Patch('plans/:id')
  updatePlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubscriptionPlanDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.billing.updatePlan(id, dto, user);
  }

  @Get('subscriptions')
  listSubscriptions(@CurrentUser() user: AuthenticatedUser) {
    return this.billing.listSubscriptions(user);
  }

  @Post('subscriptions')
  createSubscription(@Body() dto: CreateSubscriptionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.billing.createSubscription(dto, user);
  }

  @Get('subscriptions/:id')
  findSubscription(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.billing.findSubscription(id, user);
  }

  @Patch('subscriptions/:id')
  updateSubscription(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubscriptionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.billing.updateSubscription(id, dto, user);
  }

  @Post('subscriptions/:id/card-link')
  cardLink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.billing.openCardCheckout(id, user);
  }

  @Post('subscriptions/:id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.billing.cancelAtPeriodEnd(id, user);
  }

  @Post('tenants/:tenantId/access-release')
  release(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: ReleaseAccessDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.billing.releaseAccess(tenantId, { reason: dto.reason, until: new Date(dto.until) }, user);
  }

  @Post('subscriptions/:id/payments/:paymentId/manual')
  registerManualPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: RegisterManualPaymentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.billing.registerManualPayment(id, paymentId, dto, user);
  }
}
