import { Role, TenantPlano } from '@prisma/client';

/** Tarefas entra no plano a partir do Prata. Abaixo disso, só com o extra ligado. */
export function tenantTemTarefas(tenant: {
  plano: TenantPlano;
  tarefasEnabled?: boolean | null;
}) {
  return (
    tenant.plano === TenantPlano.prata ||
    tenant.plano === TenantPlano.ouro ||
    tenant.tarefasEnabled === true
  );
}

export const PLANO_MAX_USUARIOS: Record<TenantPlano, number> = {
  [TenantPlano.solo]: 2,
  [TenantPlano.bronze]: 5,
  [TenantPlano.prata]: 15,
  [TenantPlano.ouro]: 30,
};

/** Chaves alinhadas ao frontend `tenant-modules.ts`. */
const OPERACIONAL = [
  'dashboard',
  'leads',
  'funil',
  'triagem',
  'agenda',
  'imoveis',
  'clientes',
  'clientesPerdidos',
  'construtoras',
  'leadsPerdidos',
  'vendas',
  'muralChaves',
] as const;

const ADMINISTRATIVO = [
  'usuarios',
  'equipes',
  'corretores',
  'documentacao',
  'analise',
  'metas',
  'propostas',
  'contratos',
  'taxaConversao',
  'configuracoes',
] as const;

/** Módulos do administrativo que entram no toggle em massa (exceto Usuários/Config). */
const ADMINISTRATIVO_TOGGLE = [
  'equipes',
  'corretores',
  'documentacao',
  'analise',
  'metas',
  'propostas',
  'contratos',
  'taxaConversao',
] as const;

const FINANCEIRO = ['financeiro'] as const;

const OPERACOES = [
  'comercial',
  'captacao',
  'imoveisUsados',
  'locacao',
  'parcerias',
  'rh',
] as const;

const ALL = [
  ...OPERACIONAL,
  ...ADMINISTRATIVO,
  ...FINANCEIRO,
  ...OPERACOES,
] as const;

/** Preferência de menu no frontend; não persiste como módulo do tenant. */
export const HIDE_CLIENTES_NAV_KEY = 'hideClientesNav';

/** Admin do tenant vê clientes dos corretores (lista e funil). */
export const ADMIN_VER_CLIENTES_CORRETOR_KEY = 'adminVerClientesCorretor';

/** Gerentes veem leads de outras equipes e o pool geral (sem dono). */
export const GERENTE_VER_LEADS_GERAIS_KEY = 'gerenteVerLeadsGerais';

/** Gerentes têm acesso total à tela de leads perdidos. Nasce desligado. */
export const GERENTE_VER_LEADS_PERDIDOS_KEY = 'gerenteVerLeadsPerdidos';

/** Corretor, trainee e demais abaixo de gerente podem enviar no inbox WhatsApp. */
export const WHATSAPP_STAFF_CAN_SEND_KEY = 'whatsappStaffCanSend';

/** Corretor, trainee e analista podem criar propostas ligadas só a eles. */
export const CORRETORES_CRIAM_PROPOSTAS_KEY = 'corretoresCriamPropostas';

/** Mural de chaves nasce oculto. Só aparece depois que o admin ativa. */
export const MURAL_CHAVES_OPT_IN_KEY = 'muralChavesOptIn';

/** Ao entrar na análise, a ficha de documentação nasce obrigatória. */
export const FICHA_ANALISE_GUIADA_KEY = 'fichaAnaliseGuiada';

/** Funil registra análise, aprovação e venda sem ficha de documentação. */
export const VENDA_DIRETA_FUNIL_KEY = 'vendaDiretaFunil';

/** Base de leads frios. Nasce desligada. */
export const LEADS_FRIOS_KEY = 'leadsFrios';

export function muralChavesTemOperacao(
  modules: Record<string, boolean> | null | undefined,
): boolean {
  return (
    modules?.captacao === true || modules?.imoveisUsados === true
  );
}

function withNavPrefs(
  normalized: Record<string, boolean>,
  raw: Record<string, boolean>,
): Record<string, boolean> {
  if (typeof raw[HIDE_CLIENTES_NAV_KEY] === 'boolean') {
    normalized[HIDE_CLIENTES_NAV_KEY] = raw[HIDE_CLIENTES_NAV_KEY];
  }
  if (typeof raw[ADMIN_VER_CLIENTES_CORRETOR_KEY] === 'boolean') {
    normalized[ADMIN_VER_CLIENTES_CORRETOR_KEY] =
      raw[ADMIN_VER_CLIENTES_CORRETOR_KEY];
  }
  if (typeof raw[GERENTE_VER_LEADS_GERAIS_KEY] === 'boolean') {
    normalized[GERENTE_VER_LEADS_GERAIS_KEY] =
      raw[GERENTE_VER_LEADS_GERAIS_KEY];
  }
  if (typeof raw[GERENTE_VER_LEADS_PERDIDOS_KEY] === 'boolean') {
    normalized[GERENTE_VER_LEADS_PERDIDOS_KEY] =
      raw[GERENTE_VER_LEADS_PERDIDOS_KEY];
  }
  if (typeof raw[WHATSAPP_STAFF_CAN_SEND_KEY] === 'boolean') {
    normalized[WHATSAPP_STAFF_CAN_SEND_KEY] =
      raw[WHATSAPP_STAFF_CAN_SEND_KEY];
  }
  if (typeof raw[CORRETORES_CRIAM_PROPOSTAS_KEY] === 'boolean') {
    normalized[CORRETORES_CRIAM_PROPOSTAS_KEY] =
      raw[CORRETORES_CRIAM_PROPOSTAS_KEY];
  }
  if (typeof raw[MURAL_CHAVES_OPT_IN_KEY] === 'boolean') {
    normalized[MURAL_CHAVES_OPT_IN_KEY] = raw[MURAL_CHAVES_OPT_IN_KEY];
  }
  if (typeof raw[FICHA_ANALISE_GUIADA_KEY] === 'boolean') {
    normalized[FICHA_ANALISE_GUIADA_KEY] = raw[FICHA_ANALISE_GUIADA_KEY];
  }
  if (typeof raw[VENDA_DIRETA_FUNIL_KEY] === 'boolean') {
    normalized[VENDA_DIRETA_FUNIL_KEY] = raw[VENDA_DIRETA_FUNIL_KEY];
  }
  if (typeof raw[LEADS_FRIOS_KEY] === 'boolean') {
    normalized[LEADS_FRIOS_KEY] = raw[LEADS_FRIOS_KEY];
  }
  return normalized;
}

function applyMuralChavesVisibility(
  next: Record<string, boolean>,
  raw: Record<string, boolean>,
) {
  next.muralChaves =
    raw[MURAL_CHAVES_OPT_IN_KEY] === true && muralChavesTemOperacao(next);
}

const OPERACAO_DEFAULT: Record<(typeof OPERACOES)[number], boolean> = {
  comercial: true,
  captacao: false,
  imoveisUsados: false,
  locacao: false,
  parcerias: false,
  rh: true,
};

function applyOperationDefaults(next: Record<string, boolean>) {
  for (const k of OPERACOES) {
    if (typeof next[k] !== 'boolean') next[k] = OPERACAO_DEFAULT[k];
  }
}

/**
 * Recorte fixo do plano Solo: CRM pessoal (com Funil), fechamento, metas e financeiro enxuto.
 * Sem módulo Clientes / Funil de Clientes: o corretor trabalha em Leads e Funil.
 * Telas financeiras específicas são filtradas no frontend (comissao, a receber, a pagar, fluxo).
 */
const SOLO_ENABLED = new Set<string>([
  'dashboard',
  'leads',
  'leadsPerdidos',
  'funil',
  'agenda',
  'imoveis',
  'construtoras',
  'usuarios',
  'configuracoes',
  'documentacao',
  'propostas',
  'contratos',
  'vendas',
  'metas',
  'financeiro',
  'comercial',
]);

export function isAdminGroupEnabled(
  modules: Record<string, boolean> | null | undefined,
): boolean {
  if (!modules) return false;
  return ADMINISTRATIVO_TOGGLE.every((k) => modules[k] !== false);
}

/**
 * Analista exige módulo de análise/administrativo.
 * Solo/Bronze: nunca. Prata/Ouro: só com administrativo ativo.
 */
export function isAnalistaAllowed(
  plano: TenantPlano,
  modules?: Record<string, boolean> | null,
): boolean {
  if (plano === TenantPlano.bronze || plano === TenantPlano.solo) return false;
  return isAdminGroupEnabled(modules);
}

/** Gerente é papel de time — não entra no Solo. */
export function isGerenteAllowed(plano: TenantPlano): boolean {
  return plano !== TenantPlano.solo;
}

/** Perfil exclusivo do módulo Financeiro — Bronze não tem o módulo. */
export function isFinanceiroRoleAllowed(
  plano: TenantPlano,
  modules?: Record<string, boolean> | null,
): boolean {
  if (plano === TenantPlano.bronze) return false;
  if (plano === TenantPlano.solo) return true;
  return modules?.financeiro !== false;
}

export function assertRoleAllowedForPlano(
  plano: TenantPlano,
  role: Role,
  modules?: Record<string, boolean> | null,
): string | null {
  if (role === Role.gerente && !isGerenteAllowed(plano)) {
    return 'O plano Solo não inclui o perfil Gerente.';
  }
  if (role === Role.financeiro && !isFinanceiroRoleAllowed(plano, modules)) {
    if (plano === TenantPlano.bronze) {
      return 'O plano Bronze não inclui o módulo Financeiro.';
    }
    return 'O perfil Financeiro exige o módulo Financeiro ativo no plano.';
  }
  if (role === Role.analista && !isAnalistaAllowed(plano, modules)) {
    if (plano === TenantPlano.solo) {
      return 'O plano Solo não inclui o perfil Analista.';
    }
    if (plano === TenantPlano.bronze) {
      return 'O plano Bronze não inclui o perfil Analista.';
    }
    return 'O perfil Analista exige o pacote Administrativo ativo no plano.';
  }
  return null;
}

/** Normaliza o JSON persistido do tenant pelas regras do plano (ex.: /auth/me). */
export function applyPlanoModules(
  plano: TenantPlano,
  modules: unknown,
): Record<string, boolean> {
  const raw =
    modules && typeof modules === 'object' && !Array.isArray(modules)
      ? (modules as Record<string, boolean>)
      : {};
  return normalizeModulesForPlano(plano, raw);
}

/**
 * Normaliza módulos conforme regras do plano:
 * - solo: recorte fixo (CRM com funil, sem clientes + fechamento + metas + financeiro)
 * - bronze: só CRM (+ usuários/config); sem financeiro
 * - prata: administrativo XOR financeiro (se ambos, prioriza administrativo)
 * - ouro: sem restrição extra
 */
export function normalizeModulesForPlano(
  plano: TenantPlano,
  modules: Record<string, boolean>,
): Record<string, boolean> {
  if (plano === TenantPlano.solo) {
    const next: Record<string, boolean> = Object.fromEntries(
      ALL.map((k) => [k, SOLO_ENABLED.has(k)]),
    );
    for (const k of OPERACOES) {
      if (k === 'comercial') {
        next[k] = true;
      } else if (k === 'rh') {
        next[k] = modules[k] !== false;
      } else {
        next[k] = modules[k] === true;
      }
    }
    applyMuralChavesVisibility(next, modules);
    return withNavPrefs(next, modules);
  }

  const next: Record<string, boolean> = { ...modules };

  for (const k of OPERACIONAL) {
    if (typeof next[k] !== 'boolean') next[k] = true;
  }
  next.usuarios = true;
  next.configuracoes = true;

  if (plano === TenantPlano.bronze) {
    for (const k of ADMINISTRATIVO_TOGGLE) next[k] = false;
    next.financeiro = false;
  } else if (plano === TenantPlano.prata) {
    const adminOn = ADMINISTRATIVO_TOGGLE.every((k) => next[k] !== false);
    const financeOn = next.financeiro === true;
    if (adminOn && financeOn) {
      next.financeiro = false;
    } else if (financeOn && !adminOn) {
      for (const k of ADMINISTRATIVO_TOGGLE) next[k] = false;
      next.financeiro = true;
    } else if (adminOn) {
      next.financeiro = false;
    }
  }

  next.vendas = plano === TenantPlano.bronze || next.documentacao !== false;

  applyOperationDefaults(next);
  applyMuralChavesVisibility(next, modules);

  return withNavPrefs(
    Object.fromEntries(ALL.map((k) => [k, next[k] === true])),
    modules,
  );
}

/**
 * Preset de módulos por plano.
 * - solo: recorte do corretor autônomo
 * - bronze: só operacional (+ usuarios/configurações)
 * - prata: operacional + administrativo (sem financeiro por padrão)
 * - ouro: todos os módulos
 */
export function modulesPresetForPlano(
  plano: TenantPlano,
): Record<string, boolean> {
  if (plano === TenantPlano.solo) {
    return normalizeModulesForPlano(plano, {});
  }

  const enabled = new Set<string>();

  for (const k of OPERACIONAL) enabled.add(k);
  enabled.add('usuarios');
  enabled.add('configuracoes');

  if (plano === TenantPlano.prata || plano === TenantPlano.ouro) {
    for (const k of ADMINISTRATIVO) enabled.add(k);
  }
  if (plano === TenantPlano.ouro) {
    for (const k of FINANCEIRO) enabled.add(k);
  }

  return normalizeModulesForPlano(
    plano,
    Object.fromEntries(
      ALL.map((k) => {
        if ((OPERACOES as readonly string[]).includes(k)) {
          return [k, OPERACAO_DEFAULT[k as (typeof OPERACOES)[number]]];
        }
        return [k, enabled.has(k)];
      }),
    ),
  );
}

export function resolvePlanoFields(input: {
  plano: TenantPlano;
  maxUsuarios?: number;
  usuariosExtras?: number;
  iaBotEnabled?: boolean;
  modules?: Record<string, boolean> | null;
}) {
  const maxUsuarios =
    input.maxUsuarios ?? PLANO_MAX_USUARIOS[input.plano];
  const usuariosExtras = Math.max(0, input.usuariosExtras ?? 0);
  const iaBotEnabled =
    input.iaBotEnabled ?? input.plano === TenantPlano.ouro;
  const modules = normalizeModulesForPlano(
    input.plano,
    input.modules ?? modulesPresetForPlano(input.plano),
  );

  return {
    plano: input.plano,
    maxUsuarios,
    usuariosExtras,
    iaBotEnabled,
    modules,
  };
}

export function effectiveUserLimit(
  maxUsuarios: number,
  usuariosExtras: number,
): number {
  return Math.max(0, maxUsuarios) + Math.max(0, usuariosExtras);
}
