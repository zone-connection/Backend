import { Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { PrismaService } from "./prisma.service";
import { ensureLembretesPessoaisSchema } from "../lembretes/lembretes.schema";
import { ensureCrmComercialSchema } from "../crm-comercial/crm-comercial.schema";

const logger = new Logger("SchemaRepair");

export function isMissingDatabaseObject(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code === "P2021" || err.code === "P2022" || err.code === "P2010";
  }
  const message = err instanceof Error ? err.message : String(err);
  return /does not exist|não existe|Unknown (?:column|table|arg)|column .* does not exist/i.test(
    message,
  );
}

const POS_VENDA_STATEMENTS = [
  `ALTER TYPE "FunilEtapaPapel" ADD VALUE IF NOT EXISTS 'concluido'`,
  `ALTER TYPE "FunilEtapaPapel" ADD VALUE IF NOT EXISTS 'aprovado'`,
  `ALTER TYPE "FunilEtapaPapel" ADD VALUE IF NOT EXISTS 'reprovado'`,
  `ALTER TYPE "FunilEtapaPapel" ADD VALUE IF NOT EXISTS 'proposta'`,
  `ALTER TABLE "documentacoes" ADD COLUMN IF NOT EXISTS "jornada" JSONB`,
  `ALTER TABLE "documentacoes" ADD COLUMN IF NOT EXISTS "vendaSemProposta" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TYPE "FunilTipo" ADD VALUE IF NOT EXISTS 'pos_venda'`,
  `
    ALTER TABLE "vendas_usado"
      ADD COLUMN IF NOT EXISTS "posVendaRecusadoEm" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "posVendaRecusadoPorId" TEXT
  `,
  `
    ALTER TABLE "venda_usado_pos_vendas"
      ADD COLUMN IF NOT EXISTS "funilId" TEXT,
      ADD COLUMN IF NOT EXISTS "funilEtapaId" TEXT,
      ADD COLUMN IF NOT EXISTS "encaminhadoEm" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "encaminhadoPorId" TEXT,
      ADD COLUMN IF NOT EXISTS "stageEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS "lastStageChangeAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS "lastMovementAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS "prazoDueAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "alertaProximoAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
  `,
  `
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'vendas_usado_posVendaRecusadoPorId_fkey'
      ) THEN
        ALTER TABLE "vendas_usado"
          ADD CONSTRAINT "vendas_usado_posVendaRecusadoPorId_fkey"
          FOREIGN KEY ("posVendaRecusadoPorId") REFERENCES "users"("id")
          ON DELETE SET NULL ON UPDATE CASCADE;
      END IF;
    END $$
  `,
  `
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_pos_vendas_funilId_fkey'
      ) THEN
        ALTER TABLE "venda_usado_pos_vendas"
          ADD CONSTRAINT "venda_usado_pos_vendas_funilId_fkey"
          FOREIGN KEY ("funilId") REFERENCES "funis"("id")
          ON DELETE RESTRICT ON UPDATE CASCADE;
      END IF;
    END $$
  `,
  `
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_pos_vendas_funilEtapaId_fkey'
      ) THEN
        ALTER TABLE "venda_usado_pos_vendas"
          ADD CONSTRAINT "venda_usado_pos_vendas_funilEtapaId_fkey"
          FOREIGN KEY ("funilEtapaId") REFERENCES "funil_etapas"("id")
          ON DELETE RESTRICT ON UPDATE CASCADE;
      END IF;
    END $$
  `,
  `
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_pos_vendas_encaminhadoPorId_fkey'
      ) THEN
        ALTER TABLE "venda_usado_pos_vendas"
          ADD CONSTRAINT "venda_usado_pos_vendas_encaminhadoPorId_fkey"
          FOREIGN KEY ("encaminhadoPorId") REFERENCES "users"("id")
          ON DELETE SET NULL ON UPDATE CASCADE;
      END IF;
    END $$
  `,
  `CREATE INDEX IF NOT EXISTS "venda_usado_pos_vendas_tenantId_funilEtapaId_idx"
     ON "venda_usado_pos_vendas"("tenantId", "funilEtapaId")`,
  `CREATE INDEX IF NOT EXISTS "venda_usado_pos_vendas_tenantId_responsavelId_idx"
     ON "venda_usado_pos_vendas"("tenantId", "responsavelId")`,
];

export async function ensurePosVendaSchema(prisma: PrismaService) {
  for (const sql of POS_VENDA_STATEMENTS) {
    await prisma.$executeRawUnsafe(sql);
  }
}

const ROLETA_STATEMENTS = [
  `ALTER TYPE "LeadFilaEventoTipo" ADD VALUE IF NOT EXISTS 'redistribuicao'`,
  `
    ALTER TABLE "leads"
      ADD COLUMN IF NOT EXISTS "roletaAtribuidoAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "roletaPrazoAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "roletaRedistribuido" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "historicoPendente" BOOLEAN NOT NULL DEFAULT false
  `,
  `
    ALTER TABLE "documentacoes"
      ADD COLUMN IF NOT EXISTS "vendaSemProposta" BOOLEAN NOT NULL DEFAULT false
  `,
  `
    ALTER TABLE "documentacoes"
      ADD COLUMN IF NOT EXISTS "vendaSemProposta" BOOLEAN NOT NULL DEFAULT false
  `,
  `CREATE INDEX IF NOT EXISTS "leads_roletaPrazoAt_idx" ON "leads"("roletaPrazoAt")`,
  `
    ALTER TABLE "lead_fila_configs"
      ADD COLUMN IF NOT EXISTS "redistribuirMinutos" INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "filaEquipes" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "filtroCampanhas" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "outrosCanaisNaFila" BOOLEAN NOT NULL DEFAULT false
  `,
  `
    ALTER TABLE "lead_fila_membros"
      ALTER COLUMN "userId" DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS "equipeId" TEXT
  `,
  `
    CREATE TABLE IF NOT EXISTS "lead_fila_campanhas" (
      "id" TEXT NOT NULL,
      "membroId" TEXT NOT NULL,
      "canal" TEXT NOT NULL,
      "chave" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      CONSTRAINT "lead_fila_campanhas_pkey" PRIMARY KEY ("id")
    )
  `,
  `
    CREATE UNIQUE INDEX IF NOT EXISTS "lead_fila_campanhas_membroId_chave_key"
      ON "lead_fila_campanhas"("membroId", "chave")
  `,
  `
    CREATE UNIQUE INDEX IF NOT EXISTS "lead_fila_membros_configId_equipeId_key"
      ON "lead_fila_membros"("configId", "equipeId")
  `,
];

export async function ensureRoletaSchema(prisma: PrismaService) {
  for (const sql of ROLETA_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (err) {
      logger.warn(
        `Trecho da roleta não aplicado: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
}

const OPERACAO_STATEMENTS = [
  `
    DO $$ BEGIN
      CREATE TYPE "TriagemOrigem" AS ENUM ('funil', 'manual', 'retrabalho', 'caca_lead');
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `,
  `ALTER TYPE "TriagemOrigem" ADD VALUE IF NOT EXISTS 'retrabalho'`,
  `ALTER TYPE "TriagemOrigem" ADD VALUE IF NOT EXISTS 'caca_lead'`,
  `
    CREATE TABLE IF NOT EXISTS "triagem_events" (
      "id" TEXT NOT NULL,
      "leadId" TEXT NOT NULL,
      "autorId" TEXT NOT NULL,
      "texto" TEXT NOT NULL,
      "textoAnterior" TEXT,
      "stageAnterior" TEXT,
      "stageNovo" TEXT,
      "origem" "TriagemOrigem" NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "editedAt" TIMESTAMP(3),
      CONSTRAINT "triagem_events_pkey" PRIMARY KEY ("id")
    )
  `,
  `
    DO $$ BEGIN
      ALTER TABLE "triagem_events"
        ADD CONSTRAINT "triagem_events_leadId_fkey"
        FOREIGN KEY ("leadId") REFERENCES "leads"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `,
  `
    DO $$ BEGIN
      ALTER TABLE "triagem_events"
        ADD CONSTRAINT "triagem_events_autorId_fkey"
        FOREIGN KEY ("autorId") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `,
  `CREATE INDEX IF NOT EXISTS "triagem_events_leadId_idx" ON "triagem_events"("leadId")`,
  `CREATE INDEX IF NOT EXISTS "triagem_events_autorId_idx" ON "triagem_events"("autorId")`,
  `CREATE INDEX IF NOT EXISTS "triagem_events_createdAt_idx" ON "triagem_events"("createdAt")`,
  `
    ALTER TABLE "triagem_events"
      ADD COLUMN IF NOT EXISTS "textoAnterior" TEXT,
      ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3)
  `,
  `
    DO $$ BEGIN
      CREATE TYPE "AgendamentoRecurrenceFreq" AS ENUM ('unica', 'semanal', 'mensal');
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `,
  `
    ALTER TABLE "agendamentos"
      ADD COLUMN IF NOT EXISTS "atribuidoParaId" TEXT,
      ADD COLUMN IF NOT EXISTS "seriesId" TEXT,
      ADD COLUMN IF NOT EXISTS "recurrenceFreq" "AgendamentoRecurrenceFreq" NOT NULL DEFAULT 'unica',
      ADD COLUMN IF NOT EXISTS "recurrenceDays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
      ADD COLUMN IF NOT EXISTS "recurrenceUntil" TIMESTAMP(3)
  `,
  `ALTER TYPE "AgendamentoTipo" ADD VALUE IF NOT EXISTS 'bloqueio'`,
  `ALTER TYPE "AgendamentoTipo" ADD VALUE IF NOT EXISTS 'retirada_chave'`,
  `
    ALTER TABLE "agendamentos"
      ADD COLUMN IF NOT EXISTS "funilStage" TEXT,
      ADD COLUMN IF NOT EXISTS "contaAtraso" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "origemTarefa" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "empreendimentoId" TEXT,
      ADD COLUMN IF NOT EXISTS "muralChaveId" TEXT,
      ADD COLUMN IF NOT EXISTS "chaveRetiradaEm" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "imovelId" TEXT,
      ADD COLUMN IF NOT EXISTS "toleranciaAtiva" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "bloqueadoAte" TIMESTAMP(3)
  `,
  `
    ALTER TABLE "leads"
      ADD COLUMN IF NOT EXISTS "convertedTenantId" TEXT,
      ADD COLUMN IF NOT EXISTS "convertedAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "conversionSlug" TEXT,
      ADD COLUMN IF NOT EXISTS "conversionLock" TEXT,
      ADD COLUMN IF NOT EXISTS "conversionLockedAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "lastTriagemAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "lastTarefaAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "lastAtividadeAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "lastMovementAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS "prazoDueAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "alertaProximoAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "prazoAdiado" BOOLEAN NOT NULL DEFAULT false
  `,
  `CREATE UNIQUE INDEX IF NOT EXISTS "leads_convertedTenantId_key" ON "leads"("convertedTenantId")`,
  `ALTER TABLE "funis" ADD COLUMN IF NOT EXISTS "atrasoLiberacaoVoltaGerente" BOOLEAN NOT NULL DEFAULT false`,
  `
    DO $$ BEGIN
      ALTER TABLE "leads"
        ADD CONSTRAINT "leads_convertedTenantId_fkey"
        FOREIGN KEY ("convertedTenantId") REFERENCES "tenants"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `,
];

export async function ensureOperacaoSchema(prisma: PrismaService) {
  for (const sql of OPERACAO_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (err) {
      logger.warn(
        `Trecho de histórico/atividade não aplicado: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
}

const CENTRAIS_STATEMENTS = [
  `DO $$ BEGIN CREATE TYPE "OnboardingStatus" AS ENUM ('nao_iniciado', 'em_andamento', 'aguardando_cliente', 'aguardando_equipe', 'concluido', 'cancelado'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN CREATE TYPE "OnboardingEtapaStatus" AS ENUM ('pendente', 'concluida'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS "onboardings" (
    "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "platformContratoId" TEXT, "responsavelId" TEXT,
    "inicio" TIMESTAMP(3) NOT NULL, "prazoPrevisto" TIMESTAMP(3) NOT NULL,
    "status" "OnboardingStatus" NOT NULL DEFAULT 'nao_iniciado',
    "observacao" TEXT NOT NULL DEFAULT '', "justificativa" TEXT NOT NULL DEFAULT '',
    "concluidoEm" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "onboardings_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "onboarding_etapas" (
    "id" TEXT NOT NULL, "onboardingId" TEXT NOT NULL, "ordem" INTEGER NOT NULL, "titulo" TEXT NOT NULL,
    "obrigatoria" BOOLEAN NOT NULL DEFAULT true, "status" "OnboardingEtapaStatus" NOT NULL DEFAULT 'pendente',
    "pendencia" TEXT NOT NULL DEFAULT '', "observacao" TEXT NOT NULL DEFAULT '', "concluidaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "onboarding_etapas_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "onboarding_historicos" (
    "id" TEXT NOT NULL, "onboardingId" TEXT NOT NULL, "autorId" TEXT, "acao" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "onboarding_historicos_pkey" PRIMARY KEY ("id"))`,
  `DO $$ BEGIN CREATE TYPE "SuportePrioridade" AS ENUM ('baixa', 'normal', 'alta', 'urgente'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN CREATE TYPE "SuporteStatus" AS ENUM ('aberto', 'em_atendimento', 'aguardando_cliente', 'aguardando_equipe', 'resolvido', 'fechado'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS "suporte_chamados" (
    "id" TEXT NOT NULL, "codigo" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "titulo" TEXT NOT NULL, "descricao" TEXT NOT NULL,
    "categoria" TEXT NOT NULL, "prioridade" "SuportePrioridade" NOT NULL DEFAULT 'normal',
    "status" "SuporteStatus" NOT NULL DEFAULT 'aberto', "responsavelId" TEXT, "prazoEm" TIMESTAMP(3),
    "resolvidoEm" TIMESTAMP(3), "fechadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "suporte_chamados_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "suporte_mensagens" (
    "id" TEXT NOT NULL, "chamadoId" TEXT NOT NULL, "autorId" TEXT, "texto" TEXT NOT NULL,
    "interna" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "suporte_mensagens_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "suporte_historicos" (
    "id" TEXT NOT NULL, "chamadoId" TEXT NOT NULL, "autorId" TEXT, "acao" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "suporte_historicos_pkey" PRIMARY KEY ("id"))`,
  `DO $$ BEGIN CREATE TYPE "MelhoriaCategoria" AS ENUM ('funcionalidade_nova', 'melhoria_existente', 'usabilidade', 'integracao'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN CREATE TYPE "MelhoriaPrioridade" AS ENUM ('baixa', 'normal', 'alta', 'urgente'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN CREATE TYPE "MelhoriaStatus" AS ENUM ('recebida', 'em_avaliacao', 'aprovada', 'planejada', 'em_desenvolvimento', 'entregue', 'recusada', 'arquivada'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS "melhoria_solicitacoes" (
    "id" TEXT NOT NULL, "codigo" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "titulo" TEXT NOT NULL, "descricao" TEXT NOT NULL,
    "categoria" "MelhoriaCategoria" NOT NULL, "prioridade" "MelhoriaPrioridade" NOT NULL DEFAULT 'normal',
    "status" "MelhoriaStatus" NOT NULL DEFAULT 'recebida', "responsavelId" TEXT,
    "justificativaDecisao" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "melhoria_solicitacoes_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "melhoria_comentarios" (
    "id" TEXT NOT NULL, "solicitacaoId" TEXT NOT NULL, "autorId" TEXT, "texto" TEXT NOT NULL,
    "interna" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "melhoria_comentarios_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "melhoria_historicos" (
    "id" TEXT NOT NULL, "solicitacaoId" TEXT NOT NULL, "autorId" TEXT, "acao" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "melhoria_historicos_pkey" PRIMARY KEY ("id"))`,
];

export async function ensureCentraisSchema(prisma: PrismaService) {
  for (const sql of CENTRAIS_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (err) {
      logger.warn(
        `Trecho de implantação/suporte/melhorias não aplicado: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
}

export async function ensureRuntimeSchema(prisma: PrismaService) {
  try {
    await ensureRoletaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o schema da roleta.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensurePosVendaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o schema de pós-venda.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureOperacaoSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o schema de histórico e atividade.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureCentraisSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar implantação, suporte e melhorias.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureLembretesPessoaisSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o schema de lembretes.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureMfaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar a autenticação em duas etapas.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureComissaoIssSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o ISS da comissão.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureComissaoParcelasSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o parcelamento da comissão.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureComissaoSemPrevisaoSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar a comissão sem previsão.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureRateioVendaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o rateio da venda.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureLeadAtribuicaoSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o histórico de distribuição do lead.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureLeadInscricaoSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o histórico de inscrições de campanha.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureAssinaturaAvisosSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar os avisos de assinatura.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureIntegracaoChamadaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o schema de chamadas da integração.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureConstrutoraCepSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o CEP das construtoras.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureConstrutoraEmailSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o e-mail das construtoras.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureCatalogCcaEmailSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o e-mail dos CCAs.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureConstrutoraCcasSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar os CCAs das construtoras.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureImovelVisivelNoSiteSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar a visibilidade dos imóveis no site.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureMetaRhFormsSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar os formulários Meta do RH.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureMetaFormEquipesSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar os formulários Meta das equipes.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureCrmComercialSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar o CRM Comercial.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensurePropostaOrdemSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível alinhar a ordem dos valores da proposta.",
      err instanceof Error ? err.stack : err,
    );
  }
  try {
    await ensureImoveisUsadosPropostaSchema(prisma);
  } catch (err) {
    logger.error(
      "Não foi possível religar a venda de usados nas propostas.",
      err instanceof Error ? err.stack : err,
    );
  }
}

/**
 * A proposta de usado grava o interessado em /imoveis-usados.
 * Religa a operação uma vez nos tenants que já usam propostas ou captação.
 */
export async function ensureImoveisUsadosPropostaSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    UPDATE "tenants" AS t
    SET modules = COALESCE(t.modules, '{}'::jsonb)
      || jsonb_build_object(
           'imoveisUsados', true,
           'imoveisUsadosPropostaRepair', true
         )
    WHERE COALESCE((t.modules ->> 'imoveisUsadosPropostaRepair')::boolean, false) = false
      AND (
        COALESCE((t.modules ->> 'imoveisUsados')::boolean, false) = true
        OR COALESCE((t.modules ->> 'captacao')::boolean, false) = true
        OR COALESCE((t.modules ->> 'propostas')::boolean, true) = true
        OR EXISTS (SELECT 1 FROM "imoveis" i WHERE i."tenantId" = t.id)
        OR EXISTS (SELECT 1 FROM "vendas_usado" v WHERE v."tenantId" = t.id)
        OR EXISTS (SELECT 1 FROM "interessados_usado" iu WHERE iu."tenantId" = t.id)
        OR EXISTS (SELECT 1 FROM "venda_usado_propostas" p WHERE p."tenantId" = t.id)
      )
  `);
}

export async function ensurePropostaOrdemSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "tenants"
      ADD COLUMN IF NOT EXISTS "propostaValoresOrdem" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "propostas"
      ADD COLUMN IF NOT EXISTS "intercaladasTipo" TEXT NOT NULL DEFAULT ''
  `);
}

export async function ensureMetaFormEquipesSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "tenant_meta_form_equipes" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "pageId" TEXT NOT NULL,
      "formId" TEXT NOT NULL,
      "formName" TEXT NOT NULL DEFAULT '',
      "equipeId" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "tenant_meta_form_equipes_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "tenant_meta_form_equipes_tenantId_formId_key"
      ON "tenant_meta_form_equipes"("tenantId", "formId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "tenant_meta_form_equipes_tenantId_pageId_idx"
      ON "tenant_meta_form_equipes"("tenantId", "pageId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "tenant_meta_form_equipes_equipeId_idx"
      ON "tenant_meta_form_equipes"("equipeId")
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'tenant_meta_form_equipes_tenantId_fkey'
      ) THEN
        ALTER TABLE "tenant_meta_form_equipes"
          ADD CONSTRAINT "tenant_meta_form_equipes_tenantId_fkey"
          FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'tenant_meta_form_equipes_equipeId_fkey'
      ) THEN
        ALTER TABLE "tenant_meta_form_equipes"
          ADD CONSTRAINT "tenant_meta_form_equipes_equipeId_fkey"
          FOREIGN KEY ("equipeId") REFERENCES "equipes"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
}

export async function ensureMetaRhFormsSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "tenant_meta_rh_forms" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "pageId" TEXT NOT NULL,
      "formId" TEXT NOT NULL,
      "formName" TEXT NOT NULL DEFAULT '',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "tenant_meta_rh_forms_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "tenant_meta_rh_forms_tenantId_formId_key"
      ON "tenant_meta_rh_forms"("tenantId", "formId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "tenant_meta_rh_forms_tenantId_pageId_idx"
      ON "tenant_meta_rh_forms"("tenantId", "pageId")
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'tenant_meta_rh_forms_tenantId_fkey'
      ) THEN
        ALTER TABLE "tenant_meta_rh_forms"
          ADD CONSTRAINT "tenant_meta_rh_forms_tenantId_fkey"
          FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "rh_candidatos"
      ADD COLUMN IF NOT EXISTS "origem" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "campanhaNome" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "formId" TEXT,
      ADD COLUMN IF NOT EXISTS "formNome" TEXT NOT NULL DEFAULT ''
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "rh_candidatos_formId_idx"
      ON "rh_candidatos"("formId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "rh_candidato_meta_links" (
      "id" TEXT NOT NULL,
      "candidatoId" TEXT NOT NULL,
      "leadgenId" TEXT NOT NULL,
      "pageId" TEXT NOT NULL,
      "formId" TEXT,
      "formName" TEXT,
      "campaignId" TEXT,
      "campaignName" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "rh_candidato_meta_links_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "rh_candidato_meta_links_leadgenId_key"
      ON "rh_candidato_meta_links"("leadgenId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "rh_candidato_meta_links_candidatoId_idx"
      ON "rh_candidato_meta_links"("candidatoId")
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'rh_candidato_meta_links_candidatoId_fkey'
      ) THEN
        ALTER TABLE "rh_candidato_meta_links"
          ADD CONSTRAINT "rh_candidato_meta_links_candidatoId_fkey"
          FOREIGN KEY ("candidatoId") REFERENCES "rh_candidatos"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
}

export async function ensureConstrutoraCepSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "construtoras" ADD COLUMN IF NOT EXISTS "cep" TEXT`,
  );
}

export async function ensureConstrutoraEmailSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "construtoras" ADD COLUMN IF NOT EXISTS "email" TEXT`,
  );
}

export async function ensureCatalogCcaEmailSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "catalog_items" ADD COLUMN IF NOT EXISTS "email" TEXT`,
  );
}

export async function ensureConstrutoraCcasSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "construtoras" ADD COLUMN IF NOT EXISTS "ccas" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`,
  );
  await prisma.$executeRawUnsafe(`
    UPDATE "construtoras"
    SET "ccas" = ARRAY["cca"]
    WHERE "cca" IS NOT NULL
      AND btrim("cca") <> ''
      AND cardinality("ccas") = 0
  `);
}

export async function ensureImovelVisivelNoSiteSchema(prisma: PrismaService) {
  const existing = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'imoveis'
        AND column_name = 'visivelNoSite'
    ) AS "exists"`,
  );
  const already = Boolean(existing[0]?.exists);
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "imoveis" ADD COLUMN IF NOT EXISTS "visivelNoSite" BOOLEAN NOT NULL DEFAULT false`,
  );
  if (already) return;
  await prisma.$executeRawUnsafe(`
    UPDATE "imoveis" AS i
    SET "visivelNoSite" = true
    FROM "empreendimentos" AS e
    WHERE i."empreendimentoId" = e.id
      AND e."externalKey" LIKE 'captacao-imovel-%'
      AND e."visivelNoSite" = true
  `);
}

export async function ensureIntegracaoChamadaSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "integracao_chamadas" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "externalId" TEXT NOT NULL,
      "leadId" TEXT,
      "telefone" TEXT NOT NULL DEFAULT '',
      "funilId" TEXT,
      "etapaSlug" TEXT,
      "inicioEm" TIMESTAMP(3),
      "fimEm" TIMESTAMP(3),
      "resumo" TEXT NOT NULL DEFAULT '',
      "transcricao" TEXT NOT NULL DEFAULT '',
      "audioUrl" TEXT NOT NULL DEFAULT '',
      "resultado" TEXT NOT NULL DEFAULT '',
      "imoveisOfertados" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "integracao_chamadas_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "integracao_chamadas"
      ADD COLUMN IF NOT EXISTS "audioUrl" TEXT NOT NULL DEFAULT ''
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "integracao_chamadas_tenantId_externalId_key"
      ON "integracao_chamadas"("tenantId", "externalId")
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'integracao_chamadas_tenantId_fkey'
      ) THEN
        ALTER TABLE "integracao_chamadas"
          ADD CONSTRAINT "integracao_chamadas_tenantId_fkey"
          FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
}

export async function ensureAssinaturaAvisosSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "platform_contratos"
      ADD COLUMN IF NOT EXISTS "avisoVencimentoEnviadoEm" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "avisoAtrasoEnviadoEm" TIMESTAMP(3)
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "financeiro_titulos"
      ADD COLUMN IF NOT EXISTS "avisoAtrasoEnviadoEm" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "avisoProximoEnviadoEm" TIMESTAMP(3)
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "tenants"
      ADD COLUMN IF NOT EXISTS "mensalidadeVencimento" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "mensalidadeResponsavelEmail" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "mensalidadeAvisoPara" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "emailOperacional" BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS "leadsAtrasadosLimite" INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "leadsAtrasadosAvisoEm" TIMESTAMP(3)
  `);
}

export async function ensureMfaSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MfaDecision') THEN
        CREATE TYPE "MfaDecision" AS ENUM ('manter', 'recusar');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MfaAuditEvent') THEN
        CREATE TYPE "MfaAuditEvent" AS ENUM ('ativacao', 'desativacao', 'falha', 'regeneracao', 'recuperacao', 'decisao');
      END IF;
    END $$
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "totpSecretEnc" TEXT,
      ADD COLUMN IF NOT EXISTS "totpPendingEnc" TEXT,
      ADD COLUMN IF NOT EXISTS "totpEnabledAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "totpDisabledAt" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "totpLastStep" INTEGER,
      ADD COLUMN IF NOT EXISTS "mfaFailedAttempts" INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "mfaLockedUntil" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "mfaDecision" "MfaDecision",
      ADD COLUMN IF NOT EXISTS "mfaDecisionAt" TIMESTAMP(3)
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "user_mfa_recovery_codes" (
      "id" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "codeHash" TEXT NOT NULL,
      "usedAt" TIMESTAMP(3),
      CONSTRAINT "user_mfa_recovery_codes_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "user_mfa_audit" (
      "id" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "event" "MfaAuditEvent" NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "user_mfa_audit_pkey" PRIMARY KEY ("id")
    )
  `);
}

export async function ensureComissaoIssSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "financeiro_comissoes"
      ADD COLUMN IF NOT EXISTS "percentualIss" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "valorIss" DECIMAL(18, 2) NOT NULL DEFAULT 0
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "financeiro_notas_fiscais" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "numero" TEXT NOT NULL,
      "cliente" TEXT NOT NULL DEFAULT '',
      "vgv" DECIMAL(18, 2),
      "corretor" TEXT NOT NULL DEFAULT '',
      "construtora" TEXT NOT NULL DEFAULT '',
      "empreendimento" TEXT NOT NULL DEFAULT '',
      "torreBloco" TEXT NOT NULL DEFAULT '',
      "dataEmissao" TIMESTAMP(3),
      "arquivoUrl" TEXT NOT NULL DEFAULT '',
      "arquivoNome" TEXT NOT NULL DEFAULT '',
      "arquivoPublicId" TEXT NOT NULL DEFAULT '',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "financeiro_notas_fiscais_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "financeiro_comissoes"
      ADD COLUMN IF NOT EXISTS "notaFiscalId" TEXT
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "financeiro_comissoes_notaFiscalId_idx"
      ON "financeiro_comissoes"("notaFiscalId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "financeiro_notas_fiscais_tenantId_idx"
      ON "financeiro_notas_fiscais"("tenantId")
  `);
}

export async function ensureComissaoParcelasSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "financeiro_comissao_parcelas" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "comissaoId" TEXT NOT NULL,
      "numero" INTEGER NOT NULL,
      "percentual" DECIMAL(7, 4) NOT NULL,
      "valor" DECIMAL(18, 2) NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "financeiro_comissao_parcelas_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_comissaoId_numero_key"
      ON "financeiro_comissao_parcelas"("comissaoId", "numero")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_tenantId_idx"
      ON "financeiro_comissao_parcelas"("tenantId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_comissaoId_idx"
      ON "financeiro_comissao_parcelas"("comissaoId")
  `);
  await prisma.$executeRawUnsafe(`
    DROP INDEX IF EXISTS "financeiro_titulos_comissaoId_comissaoPapel_key"
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_titulos_comissaoId_comissaoPapel_parcela_key"
      ON "financeiro_titulos"("comissaoId", "comissaoPapel", "parcela")
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "financeiro_comissao_parcelas"
      ADD COLUMN IF NOT EXISTS "percentualImobiliaria" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualIss" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualTributos" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualCorretor" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualGerente" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualCaixa" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "percentualSocios" DECIMAL(7, 4) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "valorCaixa" DECIMAL(18, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "valorSocios" DECIMAL(18, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "vencimento" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "semPrevisao" BOOLEAN NOT NULL DEFAULT false
  `);
}

export async function ensureComissaoSemPrevisaoSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "financeiro_comissoes"
      ALTER COLUMN "dataPrevistaRecebimento" DROP NOT NULL
  `);
}

export async function ensureRateioVendaSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "documentacao_participantes" (
      "id" TEXT NOT NULL,
      "documentacaoId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "papel" TEXT NOT NULL,
      "percentualVgv" DECIMAL(7, 4) NOT NULL,
      "principal" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "documentacao_participantes_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "documentacao_participantes_documentacaoId_userId_key"
      ON "documentacao_participantes"("documentacaoId", "userId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "documentacao_participantes_userId_idx"
      ON "documentacao_participantes"("userId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "financeiro_comissao_fatias" (
      "id" TEXT NOT NULL,
      "comissaoId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "papel" TEXT NOT NULL,
      "percentual" DECIMAL(7, 4) NOT NULL,
      "valor" DECIMAL(18, 2) NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "financeiro_comissao_fatias_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_comissao_fatias_comissaoId_userId_key"
      ON "financeiro_comissao_fatias"("comissaoId", "userId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "financeiro_comissao_fatias_userId_idx"
      ON "financeiro_comissao_fatias"("userId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "venda_usado_participantes" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "vendaUsadoId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "papel" TEXT NOT NULL,
      "percentualVgv" DECIMAL(7, 4) NOT NULL,
      "principal" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "venda_usado_participantes_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "venda_usado_participantes_vendaUsadoId_userId_key"
      ON "venda_usado_participantes"("vendaUsadoId", "userId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "venda_usado_participantes_tenantId_idx"
      ON "venda_usado_participantes"("tenantId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "venda_usado_participantes_userId_idx"
      ON "venda_usado_participantes"("userId")
  `);
}

export async function ensureLeadAtribuicaoSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LeadAtribuicaoAcao') THEN
        CREATE TYPE "LeadAtribuicaoAcao" AS ENUM (
          'entrada',
          'distribuicao',
          'reatribuicao',
          'troca_equipe',
          'roleta',
          'redistribuicao',
          'desvinculo',
          'caca'
        );
      END IF;
    END $$
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TYPE "LeadAtribuicaoAcao" ADD VALUE IF NOT EXISTS 'transformacao'
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "lead_reatribuicoes"
      ADD COLUMN IF NOT EXISTS "actorId" TEXT,
      ADD COLUMN IF NOT EXISTS "acao" "LeadAtribuicaoAcao" NOT NULL DEFAULT 'reatribuicao'
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "lead_reatribuicoes_actorId_idx"
      ON "lead_reatribuicoes"("actorId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "lead_reatribuicoes_leadId_createdAt_idx"
      ON "lead_reatribuicoes"("leadId", "createdAt")
  `);
}

export async function ensureLeadInscricaoSchema(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "lead_inscricoes_campanha" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "leadId" TEXT NOT NULL,
      "leadgenId" TEXT NOT NULL,
      "campanha" TEXT NOT NULL,
      "origem" TEXT NOT NULL DEFAULT 'Meta',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "lead_inscricoes_campanha_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "lead_inscricoes_campanha_leadgenId_key"
      ON "lead_inscricoes_campanha"("leadgenId")
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "lead_inscricoes_campanha_leadId_createdAt_idx"
      ON "lead_inscricoes_campanha"("leadId", "createdAt")
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'lead_inscricoes_campanha_tenantId_fkey'
      ) THEN
        ALTER TABLE "lead_inscricoes_campanha"
          ADD CONSTRAINT "lead_inscricoes_campanha_tenantId_fkey"
          FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'lead_inscricoes_campanha_leadId_fkey'
      ) THEN
        ALTER TABLE "lead_inscricoes_campanha"
          ADD CONSTRAINT "lead_inscricoes_campanha_leadId_fkey"
          FOREIGN KEY ("leadId") REFERENCES "leads"("id")
          ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$
  `);
}
