-- Fundação do Billing. Somente estruturas novas; nenhum dado existente é alterado.

CREATE TYPE "BillingCurrency" AS ENUM ('BRL');

CREATE TYPE "SubscriptionOperationalStatus" AS ENUM ('pendente', 'ativa', 'pausada', 'cancelada');

CREATE TYPE "SubscriptionFinancialStatus" AS ENUM ('pendente', 'em_dia', 'em_atraso', 'cancelado', 'suspenso');

CREATE TYPE "BillingPaymentStatus" AS ENUM ('pendente', 'aprovado', 'recusado', 'estornado', 'cancelado');

CREATE TYPE "BillingPaymentProvider" AS ENUM ('mercadopago', 'manual');

CREATE TYPE "BillingPaymentMethodKind" AS ENUM ('cartao', 'pix', 'boleto');

CREATE TYPE "BillingPaymentMethodStatus" AS ENUM ('ativo', 'inativo');

CREATE TYPE "BillingWebhookProvider" AS ENUM ('mercadopago');

CREATE TYPE "BillingWebhookStatus" AS ENUM ('recebido', 'processado', 'ignorado', 'falhou');

CREATE TYPE "SubscriptionHistoryEvent" AS ENUM (
  'assinatura_criada',
  'valor_alterado',
  'vencimento_alterado',
  'pausada',
  'retomada',
  'cancelamento_agendado',
  'cancelada',
  'pagamento_aprovado',
  'pagamento_recusado',
  'bloqueio_inadimplencia',
  'liberacao_manual',
  'liberacao_manual_revogada'
);

CREATE TYPE "TenantAccessMode" AS ENUM ('liberado', 'bloqueado_inadimplencia', 'liberado_manualmente');

CREATE TYPE "BillingNotificationKind" AS ENUM ('link_cartao', 'vencimento', 'atraso', 'bloqueio', 'regularizacao');

CREATE TABLE "subscription_plans" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "defaultAmount" DECIMAL(18,2) NOT NULL,
  "currency" "BillingCurrency" NOT NULL DEFAULT 'BRL',
  "intervalMonths" INTEGER NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "tenantPlano" "TenantPlano",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "subscriptions" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "planId" TEXT,
  "platformContratoId" TEXT,
  "amount" DECIMAL(18,2) NOT NULL,
  "currency" "BillingCurrency" NOT NULL DEFAULT 'BRL',
  "billingAnchorDay" INTEGER NOT NULL,
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "nextDueDate" TIMESTAMP(3),
  "operationalStatus" "SubscriptionOperationalStatus" NOT NULL DEFAULT 'pendente',
  "financialStatus" "SubscriptionFinancialStatus" NOT NULL DEFAULT 'pendente',
  "mpPreapprovalId" TEXT,
  "externalReference" TEXT NOT NULL,
  "payerEmail" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "pausedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "billing_payments" (
  "id" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "competence" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "currency" "BillingCurrency" NOT NULL DEFAULT 'BRL',
  "dueDate" TIMESTAMP(3) NOT NULL,
  "status" "BillingPaymentStatus" NOT NULL DEFAULT 'pendente',
  "paymentProvider" "BillingPaymentProvider" NOT NULL,
  "paymentMethod" "BillingPaymentMethodKind" NOT NULL,
  "paidAt" TIMESTAMP(3),
  "mpPaymentId" TEXT,
  "mpAuthorizedPaymentId" TEXT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastFailureReason" TEXT NOT NULL DEFAULT '',
  "externalReference" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "billing_payment_methods" (
  "id" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "mpCardId" TEXT NOT NULL,
  "brand" TEXT NOT NULL DEFAULT '',
  "lastFour" TEXT NOT NULL DEFAULT '',
  "expirationMonth" INTEGER NOT NULL,
  "expirationYear" INTEGER NOT NULL,
  "status" "BillingPaymentMethodStatus" NOT NULL DEFAULT 'ativo',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "billing_payment_methods_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "billing_payment_webhooks" (
  "id" TEXT NOT NULL,
  "provider" "BillingWebhookProvider" NOT NULL,
  "notificationId" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "BillingWebhookStatus" NOT NULL DEFAULT 'recebido',
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "billing_payment_webhooks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "subscription_histories" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "actorUserId" TEXT,
  "eventType" "SubscriptionHistoryEvent" NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_histories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tenant_access" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "mode" "TenantAccessMode" NOT NULL DEFAULT 'liberado',
  "blockedAt" TIMESTAMP(3),
  "manualReleaseByUserId" TEXT,
  "manualReleaseAt" TIMESTAMP(3),
  "manualReleaseReason" TEXT NOT NULL DEFAULT '',
  "manualReleaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tenant_access_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "billing_notifications" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "paymentId" TEXT,
  "kind" "BillingNotificationKind" NOT NULL,
  "to" TEXT NOT NULL,
  "sentAt" TIMESTAMP(3),
  "dedupeKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_notifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscription_plans_active_idx" ON "subscription_plans"("active");

CREATE UNIQUE INDEX "subscriptions_mpPreapprovalId_key" ON "subscriptions"("mpPreapprovalId");
CREATE UNIQUE INDEX "subscriptions_externalReference_key" ON "subscriptions"("externalReference");
CREATE INDEX "subscriptions_tenantId_idx" ON "subscriptions"("tenantId");
CREATE INDEX "subscriptions_tenantId_operationalStatus_idx" ON "subscriptions"("tenantId", "operationalStatus");
CREATE INDEX "subscriptions_financialStatus_idx" ON "subscriptions"("financialStatus");
CREATE INDEX "subscriptions_nextDueDate_idx" ON "subscriptions"("nextDueDate");
CREATE INDEX "subscriptions_platformContratoId_idx" ON "subscriptions"("platformContratoId");

CREATE UNIQUE INDEX "billing_payments_subscriptionId_competence_key" ON "billing_payments"("subscriptionId", "competence");
CREATE UNIQUE INDEX "billing_payments_mpPaymentId_key" ON "billing_payments"("mpPaymentId");
CREATE UNIQUE INDEX "billing_payments_mpAuthorizedPaymentId_key" ON "billing_payments"("mpAuthorizedPaymentId");
CREATE UNIQUE INDEX "billing_payments_externalReference_key" ON "billing_payments"("externalReference");
CREATE INDEX "billing_payments_tenantId_idx" ON "billing_payments"("tenantId");
CREATE INDEX "billing_payments_tenantId_status_idx" ON "billing_payments"("tenantId", "status");
CREATE INDEX "billing_payments_dueDate_idx" ON "billing_payments"("dueDate");
CREATE INDEX "billing_payments_status_idx" ON "billing_payments"("status");

CREATE INDEX "billing_payment_methods_tenantId_idx" ON "billing_payment_methods"("tenantId");
CREATE INDEX "billing_payment_methods_subscriptionId_status_idx" ON "billing_payment_methods"("subscriptionId", "status");

CREATE UNIQUE INDEX "billing_payment_webhooks_provider_notificationId_key" ON "billing_payment_webhooks"("provider", "notificationId");
CREATE INDEX "billing_payment_webhooks_status_idx" ON "billing_payment_webhooks"("status");

CREATE INDEX "subscription_histories_tenantId_createdAt_idx" ON "subscription_histories"("tenantId", "createdAt");
CREATE INDEX "subscription_histories_subscriptionId_idx" ON "subscription_histories"("subscriptionId");
CREATE INDEX "subscription_histories_eventType_idx" ON "subscription_histories"("eventType");

CREATE UNIQUE INDEX "tenant_access_tenantId_key" ON "tenant_access"("tenantId");
CREATE INDEX "tenant_access_mode_idx" ON "tenant_access"("mode");
CREATE INDEX "tenant_access_manualReleaseUntil_idx" ON "tenant_access"("manualReleaseUntil");

CREATE UNIQUE INDEX "billing_notifications_dedupeKey_key" ON "billing_notifications"("dedupeKey");
CREATE INDEX "billing_notifications_tenantId_idx" ON "billing_notifications"("tenantId");
CREATE INDEX "billing_notifications_subscriptionId_idx" ON "billing_notifications"("subscriptionId");
CREATE INDEX "billing_notifications_paymentId_idx" ON "billing_notifications"("paymentId");

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_platformContratoId_fkey"
  FOREIGN KEY ("platformContratoId") REFERENCES "platform_contratos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "billing_payments"
  ADD CONSTRAINT "billing_payments_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "billing_payments"
  ADD CONSTRAINT "billing_payments_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "billing_payment_methods"
  ADD CONSTRAINT "billing_payment_methods_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "billing_payment_methods"
  ADD CONSTRAINT "billing_payment_methods_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "subscription_histories"
  ADD CONSTRAINT "subscription_histories_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscription_histories"
  ADD CONSTRAINT "subscription_histories_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "subscription_histories"
  ADD CONSTRAINT "subscription_histories_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tenant_access"
  ADD CONSTRAINT "tenant_access_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_access"
  ADD CONSTRAINT "tenant_access_manualReleaseByUserId_fkey"
  FOREIGN KEY ("manualReleaseByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "billing_notifications"
  ADD CONSTRAINT "billing_notifications_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "billing_notifications"
  ADD CONSTRAINT "billing_notifications_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "billing_notifications"
  ADD CONSTRAINT "billing_notifications_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "billing_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
