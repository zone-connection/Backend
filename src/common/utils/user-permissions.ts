import { Role } from '@prisma/client';

export type UserPermissions = {
  modules: Record<string, boolean>;
  actions: Record<string, boolean>;
};

export const PERMISSION_MODULES = [
  { key: 'dashboard', label: 'Dashboard', routes: ['/dashboard'], group: 'operacao' },
  { key: 'leads', label: 'Leads', routes: ['/leads'], group: 'operacao' },
  { key: 'funil', label: 'Funil', routes: ['/funil'], group: 'operacao' },
  { key: 'triagem', label: 'Triagem', routes: ['/triagem'], group: 'operacao' },
  { key: 'agenda', label: 'Agenda', routes: ['/agenda'], group: 'operacao' },
  {
    key: 'clientes',
    label: 'Clientes',
    routes: ['/clientes', '/funil-clientes'],
    group: 'operacao',
  },
  {
    key: 'leadsPerdidos',
    label: 'Leads perdidos',
    routes: ['/leads-perdidos'],
    group: 'operacao',
  },
  {
    key: 'clientesPerdidos',
    label: 'Perda de cliente',
    routes: ['/clientes-perdidos'],
    group: 'operacao',
  },
  {
    key: 'treinamento',
    label: 'Treinamento',
    routes: ['/treinamento'],
    group: 'operacao',
  },
  {
    key: 'captacao',
    label: 'Captação de imóveis',
    routes: ['/captacao'],
    group: 'operacao',
  },
  {
    key: 'imoveisUsados',
    label: 'Venda de imóveis usados',
    routes: ['/imoveis-usados'],
    group: 'operacao',
  },
  {
    key: 'documentacao',
    label: 'Documentação',
    routes: ['/documentacao', '/processos'],
    group: 'fechamento',
  },
  { key: 'propostas', label: 'Propostas', routes: ['/propostas'], group: 'fechamento' },
  { key: 'contratos', label: 'Contratos', routes: ['/contratos'], group: 'fechamento' },
  { key: 'vendas', label: 'Vendas', routes: ['/vendas'], group: 'fechamento' },
  {
    key: 'construtoras',
    label: 'Construtoras',
    routes: ['/construtoras'],
    group: 'catalogo',
  },
  { key: 'imoveis', label: 'Imóveis', routes: ['/imoveis'], group: 'catalogo' },
  { key: 'corretores', label: 'Ranking', routes: ['/corretores'], group: 'gestao' },
  { key: 'atrasos', label: 'Atrasos', routes: ['/atrasos'], group: 'gestao' },
  { key: 'presenca', label: 'Presença', routes: ['/presenca'], group: 'gestao' },
  {
    key: 'muralChaves',
    label: 'Mural de chaves',
    routes: ['/mural-chaves'],
    group: 'gestao',
  },
  { key: 'metas', label: 'Metas', routes: ['/metas'], group: 'gestao' },
  { key: 'analise', label: 'Análise', routes: ['/resultado'], group: 'gestao' },
  {
    key: 'taxaConversao',
    label: 'Taxa de conversão',
    routes: ['/taxa-conversao'],
    group: 'gestao',
  },
  { key: 'equipes', label: 'Equipes', routes: ['/equipes'], group: 'gestao' },
  { key: 'usuarios', label: 'Usuários', routes: ['/usuarios'], group: 'gestao' },
  {
    key: 'permissoes',
    label: 'Permissões',
    routes: ['/permissoes'],
    group: 'gestao',
  },
  {
    key: 'configuracoes',
    label: 'Configurações',
    routes: ['/configuracoes'],
    group: 'gestao',
  },
  {
    key: 'conexoes',
    label: 'Conexões Facebook e OLX',
    routes: ['/conexoes'],
    group: 'gestao',
  },
  {
    key: 'financeiro',
    label: 'Financeiro',
    routes: ['/financeiro'],
    group: 'financeiro',
  },
  {
    key: 'comissao',
    label: 'Comissões',
    routes: ['/financeiro/comissao'],
    group: 'financeiro',
  },
] as const;

export const PERMISSION_ACTIONS = [
  {
    key: 'conexoes.somente',
    label: 'Somente visualizar Facebook e OLX',
    module: 'conexoes',
  },
  { key: 'leads.view', label: 'Visualizar leads', module: 'leads' },
  { key: 'leads.create', label: 'Criar leads', module: 'leads' },
  { key: 'leads.edit', label: 'Editar leads', module: 'leads' },
  { key: 'leads.delete', label: 'Excluir leads', module: 'leads' },
  { key: 'leads.viewLost', label: 'Visualizar leads perdidos', module: 'leads' },
  {
    key: 'leads.viewOthers',
    label: 'Visualizar leads de outros corretores',
    module: 'leads',
  },
  { key: 'leads.changeOwner', label: 'Alterar responsável pelo lead', module: 'leads' },
  { key: 'leads.export', label: 'Exportar leads', module: 'leads' },
  { key: 'vendas.importar', label: 'Importar planilha de vendas', module: 'vendas' },
  { key: 'financeiro.access', label: 'Acessar Financeiro', module: 'financeiro' },
  {
    key: 'financeiro.pagar.view',
    label: 'Visualizar contas a pagar',
    module: 'financeiro',
  },
  {
    key: 'financeiro.pagar.create',
    label: 'Criar contas a pagar',
    module: 'financeiro',
  },
  {
    key: 'financeiro.pagar.edit',
    label: 'Editar contas a pagar',
    module: 'financeiro',
  },
  {
    key: 'financeiro.pagar.delete',
    label: 'Excluir contas a pagar',
    module: 'financeiro',
  },
  {
    key: 'financeiro.receber.view',
    label: 'Visualizar contas a receber',
    module: 'financeiro',
  },
  {
    key: 'financeiro.receber.create',
    label: 'Criar contas a receber',
    module: 'financeiro',
  },
  {
    key: 'financeiro.receber.edit',
    label: 'Editar contas a receber',
    module: 'financeiro',
  },
  {
    key: 'financeiro.receber.delete',
    label: 'Excluir contas a receber',
    module: 'financeiro',
  },
  { key: 'financeiro.fluxo', label: 'Visualizar fluxo de caixa', module: 'financeiro' },
  { key: 'financeiro.comissao', label: 'Acessar comissões', module: 'financeiro' },
  {
    key: 'financeiro.export',
    label: 'Exportar informações financeiras',
    module: 'financeiro',
  },
  {
    key: 'muralChaves.gerenciar',
    label: 'Gerenciar chaves (cadastro, retirada manual e devolução)',
    module: 'muralChaves',
  },
  {
    key: 'muralChaves.identificador',
    label: 'Alterar identificador da chave',
    module: 'muralChaves',
  },
  {
    key: 'arquivos.tags.gerir',
    label: 'Criar e editar tags de documentos',
    module: 'configuracoes',
  },
  {
    key: 'arquivos.zip',
    label: 'Baixar todos os documentos (ZIP)',
    module: 'configuracoes',
  },
  {
    key: 'arquivos.compartilhar',
    label: 'Compartilhar documentos por e-mail',
    module: 'configuracoes',
  },
] as const;

const ROLE_DEFAULT_ROUTES: Record<Role, readonly string[]> = {
  super_admin: [
    '/perfil',
    '/tenants',
    '/guia',
    '/dashboard',
    '/leads',
    '/caca-lead',
    '/funil',
    '/agenda',
    '/metas',
    '/treinamento',
    '/contratos',
    '/vendas',
    '/configuracoes',
    '/financeiro',
    '/presenca',
    '/mural-chaves',
  ],
  admin: [
    '/dashboard',
    '/vendas',
    '/leads',
    '/caca-lead',
    '/funil',
    '/funil-clientes',
    '/agenda',
    '/imoveis',
    '/treinamento',
    '/clientes',
    '/corretores',
    '/atrasos',
    '/presenca',
    '/mural-chaves',
    '/metas',
    '/triagem',
    '/documentacao',
    '/processos',
    '/resultado',
    '/usuarios',
    '/permissoes',
    '/equipes',
    '/construtoras',
    '/leads-perdidos',
    '/taxa-conversao',
    '/propostas',
    '/contratos',
    '/financeiro',
    '/rh',
    '/configuracoes',
    '/perfil',
  ],
  gerente: [
    '/dashboard',
    '/vendas',
    '/leads',
    '/caca-lead',
    '/funil',
    '/funil-clientes',
    '/agenda',
    '/imoveis',
    '/treinamento',
    '/clientes',
    '/corretores',
    '/atrasos',
    '/presenca',
    '/mural-chaves',
    '/metas',
    '/triagem',
    '/documentacao',
    '/processos',
    '/resultado',
    '/usuarios',
    '/construtoras',
    '/propostas',
    '/contratos',
    '/financeiro/comissao',
    '/configuracoes',
    '/perfil',
  ],
  corretor: [
    '/dashboard',
    '/leads',
    '/caca-lead',
    '/funil',
    '/funil-clientes',
    '/agenda',
    '/imoveis',
    '/treinamento',
    '/clientes',
    '/clientes-perdidos',
    '/mural-chaves',
    '/metas',
    '/triagem',
    '/documentacao',
    '/processos',
    '/contratos',
    '/vendas',
    '/construtoras',
    '/propostas',
    '/financeiro/comissao',
    '/perfil',
  ],
  analista: [
    '/caca-lead',
    '/resultado',
    '/presenca',
    '/mural-chaves',
    '/documentacao',
    '/processos',
    '/propostas',
    '/contratos',
    '/imoveis',
    '/treinamento',
    '/construtoras',
    '/usuarios',
    '/configuracoes',
    '/perfil',
  ],
  financeiro: [
    '/caca-lead',
    '/financeiro/visao-geral',
    '/financeiro/clientes-fornecedores',
    '/financeiro/movimentacao',
    '/financeiro/fluxo-caixa',
    '/financeiro/contas-a-receber',
    '/financeiro/contas-a-pagar',
    '/financeiro/despesas',
    '/financeiro/comissao',
    '/presenca',
    '/mural-chaves',
    '/perfil',
  ],
  rh: ['/rh', '/perfil'],
  treinee: [
    '/dashboard',
    '/leads',
    '/caca-lead',
    '/funil',
    '/funil-clientes',
    '/agenda',
    '/imoveis',
    '/treinamento',
    '/clientes',
    '/clientes-perdidos',
    '/presenca',
    '/mural-chaves',
    '/metas',
    '/triagem',
    '/documentacao',
    '/processos',
    '/contratos',
    '/vendas',
    '/propostas',
    '/financeiro/comissao',
    '/construtoras',
    '/configuracoes',
    '/perfil',
  ],
  /** Solo: acesso só via permissions liberadas pelo admin. */
  assistente: ['/perfil', '/caca-lead', '/presenca', '/mural-chaves'],
};

function roleHasRoute(role: Role, route: string): boolean {
  return ROLE_DEFAULT_ROUTES[role].some(
    (allowed) => route === allowed || route.startsWith(`${allowed}/`),
  );
}

export function emptyPermissions(): UserPermissions {
  return { modules: {}, actions: {} };
}

export function sanitizeUserPermissions(raw: unknown): UserPermissions {
  const next = emptyPermissions();
  if (!raw || typeof raw !== 'object') return next;
  const obj = raw as { modules?: unknown; actions?: unknown };
  if (obj.modules && typeof obj.modules === 'object') {
    const modules = obj.modules as Record<string, unknown>;
    for (const item of PERMISSION_MODULES) {
      if (typeof modules[item.key] === 'boolean') {
        next.modules[item.key] = modules[item.key] as boolean;
      }
    }
  }
  if (obj.actions && typeof obj.actions === 'object') {
    const actions = obj.actions as Record<string, unknown>;
    const verbs = new Set(['view', 'create', 'edit', 'delete']);
    for (const [key, value] of Object.entries(actions)) {
      if (typeof value !== 'boolean') continue;
      if (PERMISSION_ACTIONS.some((item) => item.key === key)) {
        next.actions[key] = value;
        continue;
      }
      const [moduleKey, verb] = key.split('.');
      if (
        verbs.has(verb) &&
        PERMISSION_MODULES.some((item) => item.key === moduleKey)
      ) {
        next.actions[key] = value;
      }
    }
  }
  return next;
}

export function defaultsFromRole(role: Role): UserPermissions {
  const modules: Record<string, boolean> = {};
  for (const item of PERMISSION_MODULES) {
    if (item.key === 'financeiro') {
      modules.financeiro = ROLE_DEFAULT_ROUTES[role].some(
        (route) =>
          route === '/financeiro' ||
          (route.startsWith('/financeiro/') && route !== '/financeiro/comissao'),
      );
      continue;
    }
    if (item.key === 'comissao') {
      modules.comissao = roleHasRoute(role, '/financeiro/comissao');
      continue;
    }
    modules[item.key] = item.routes.some((route) => roleHasRoute(role, route));
  }

  const gestor = role === Role.admin || role === Role.gerente;
  const finUser =
    role === Role.admin ||
    role === Role.gerente ||
    role === Role.super_admin ||
    role === Role.financeiro;

  const actions: Record<string, boolean> = {
    'leads.view': Boolean(modules.leads),
    'leads.create': Boolean(modules.leads),
    'leads.edit': Boolean(modules.leads),
    'leads.delete': role === Role.admin || role === Role.super_admin,
    'leads.viewLost': Boolean(modules.leadsPerdidos),
    'leads.viewOthers':
      role === Role.admin ||
      role === Role.super_admin ||
      role === Role.gerente ||
      role === Role.analista,
    'leads.changeOwner': gestor,
    'leads.export': gestor,
    'financeiro.access': Boolean(modules.financeiro),
    'financeiro.pagar.view': finUser && Boolean(modules.financeiro),
    'financeiro.pagar.create': finUser && Boolean(modules.financeiro),
    'financeiro.pagar.edit': finUser && Boolean(modules.financeiro),
    'financeiro.pagar.delete': finUser && Boolean(modules.financeiro),
    'financeiro.receber.view': finUser && Boolean(modules.financeiro),
    'financeiro.receber.create': finUser && Boolean(modules.financeiro),
    'financeiro.receber.edit': finUser && Boolean(modules.financeiro),
    'financeiro.receber.delete': finUser && Boolean(modules.financeiro),
    'financeiro.fluxo': finUser && Boolean(modules.financeiro),
    'financeiro.comissao': Boolean(modules.comissao),
    'vendas.importar':
      role === Role.admin || role === Role.gerente || role === Role.super_admin,
    'financeiro.export': role === Role.admin,
    'muralChaves.gerenciar':
      role === Role.admin ||
      role === Role.gerente ||
      role === Role.super_admin,
    'muralChaves.identificador':
      role === Role.admin || role === Role.super_admin,
  };

  for (const item of PERMISSION_MODULES) {
    if (modules[item.key] !== true) continue;
    const view = `${item.key}.view`;
    const create = `${item.key}.create`;
    const edit = `${item.key}.edit`;
    const remove = `${item.key}.delete`;
    if (actions[view] === undefined) actions[view] = true;
    if (actions[create] === undefined) actions[create] = true;
    if (actions[edit] === undefined) actions[edit] = true;
    if (actions[remove] === undefined) {
      actions[remove] = role === Role.admin || role === Role.super_admin;
    }
  }

  return { modules, actions };
}

export function mergePermissions(
  base: UserPermissions,
  override?: UserPermissions | null,
): UserPermissions {
  return {
    modules: { ...base.modules, ...(override?.modules ?? {}) },
    actions: { ...base.actions, ...(override?.actions ?? {}) },
  };
}

export function storedModuleEnabled(
  stored: UserPermissions | null | undefined,
  moduleKey: string,
): boolean {
  return stored?.modules?.[moduleKey] === true;
}

/** Módulo ligado para este usuário e que o cargo, sozinho, não traz. */
export function moduleGrantedBeyondRole(
  role: Role,
  stored: UserPermissions | null | undefined,
  moduleKey: string,
): boolean {
  if (stored?.modules?.[moduleKey] !== true) return false;
  return defaultsFromRole(role).modules[moduleKey] !== true;
}

function grantActionsOfExtraModules(
  role: Role,
  stored: UserPermissions | null | undefined,
  merged: UserPermissions,
) {
  if (!stored?.modules) return;
  const defaults = defaultsFromRole(role);
  for (const item of PERMISSION_MODULES) {
    if (stored.modules[item.key] !== true) continue;
    if (defaults.modules[item.key] === true) continue;
    merged.modules[item.key] = true;
    for (const action of PERMISSION_ACTIONS) {
      const sameModule = action.module === item.key;
      const comissao =
        item.key === 'comissao' && action.key === 'financeiro.comissao';
      const financeiro =
        item.key === 'financeiro' && action.module === 'financeiro';
      if (sameModule || comissao || financeiro) {
        if (action.key === 'vendas.importar') continue;
        if (stored.actions?.[action.key] === false) continue;
        merged.actions[action.key] = true;
      }
    }
  }
}

export function effectivePermissions(
  role: Role,
  stored?: UserPermissions | null,
): UserPermissions {
  const merged = mergePermissions(defaultsFromRole(role), stored);
  if (role === Role.corretor && stored?.modules?.presenca !== true) {
    merged.modules.presenca = false;
  }
  grantActionsOfExtraModules(role, stored, merged);
  return merged;
}

/** Planilha de vendas: permissão explícita, ou módulo Vendas ligado sem essa ação desligada. */
export function canImportVendasPlanilha(
  role: Role,
  stored: UserPermissions | null | undefined,
): boolean {
  if (stored?.actions?.['vendas.importar'] === false) return false;
  if (stored?.actions?.['vendas.importar'] === true) return true;
  if (role === Role.admin || role === Role.gerente || role === Role.super_admin) {
    return true;
  }
  return stored?.modules?.vendas === true && stored?.actions?.['vendas.create'] !== false;
}

export function hasUserAction(
  role: Role,
  stored: UserPermissions | null | undefined,
  action: string,
): boolean {
  return effectivePermissions(role, stored).actions[action] === true;
}

export function hasUserModule(
  role: Role,
  stored: UserPermissions | null | undefined,
  moduleKey: string,
): boolean {
  return effectivePermissions(role, stored).modules[moduleKey] === true;
}

export function hasAnyUserModule(
  role: Role,
  stored: UserPermissions | null | undefined,
  moduleKeys: readonly string[],
): boolean {
  return moduleKeys.some((key) => hasUserModule(role, stored, key));
}

/** Prefixos de escrita que continuam restritos ao cargo (não bastam módulos). */
const SENSITIVE_WRITE_PREFIXES = ['users', 'tenants', 'equipes', 'presenca'] as const;

/**
 * Módulos de permissão que liberam um path da API além do @Roles.
 * Um path pode mapear para mais de um módulo (ex.: ranking serve Dashboard e Taxa).
 */
export function modulesForApiPath(rawPath: string, method?: string): string[] {
  const path = rawPath
    .split('?')[0]
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/^api\//, '');

  if (path.startsWith('leads-frios')) return ['leads'];
  if (path.startsWith('leads/monitoramento')) return ['atrasos'];
  if (path.startsWith('leads/perdidos') || path.startsWith('leads/clientes-perdidos')) {
    return path.includes('clientes-perdidos')
      ? ['clientesPerdidos']
      : ['leadsPerdidos'];
  }
  if (path.startsWith('dashboard/ranking')) {
    return ['corretores', 'taxaConversao', 'dashboard'];
  }
  if (path.startsWith('dashboard')) {
    return ['dashboard', 'taxaConversao', 'corretores'];
  }
  if (path.includes('financeiro/comissao') || path.includes('financeiro/comissoes')) {
    return ['comissao', 'financeiro'];
  }
  if (path.includes('financeiro')) return ['financeiro'];
  if (path.startsWith('presenca')) return ['presenca'];
  if (path.startsWith('mural-chaves')) return ['muralChaves'];
  if (path.startsWith('cadastro-vendas')) return ['vendas'];
  if (path.startsWith('documentacao')) return ['documentacao', 'vendas'];
  if (path.startsWith('processos')) return ['leads', 'documentacao'];
  if (path.startsWith('propostas')) return ['propostas'];
  if (path.startsWith('contratos')) return ['contratos'];
  if (path.startsWith('funis')) return ['funil'];
  if (path.startsWith('leads')) return ['leads'];
  if (path.startsWith('agenda') || path.startsWith('tarefas') || path.startsWith('lembretes')) {
    return ['agenda'];
  }
  if (path.startsWith('rh') || path.startsWith('funcionarios')) return ['usuarios'];
  if (path.startsWith('atendimento')) return ['leads'];
  if (path.startsWith('listas-documentos')) return ['documentacao'];
  if (path.startsWith('arquivos')) return ['documentacao', 'leads'];
  if (path.startsWith('users/') && path.includes('/presence')) {
    return ['usuarios', 'presenca'];
  }
  if (path.startsWith('users')) return ['usuarios'];
  if (path.startsWith('equipes')) {
    const reading =
      httpPermissionVerb(method ?? 'GET') === 'view' && !path.includes('/opcoes/');
    return reading
      ? ['equipes', 'vendas', 'documentacao', 'corretores', 'leads', 'funil', 'agenda']
      : ['equipes'];
  }
  if (path.startsWith('analise')) return ['analise'];
  if (path.startsWith('metas')) return ['metas'];
  if (path.startsWith('integrations/meta') || path.startsWith('integrations/grupozap')) {
    return ['conexoes'];
  }
  if (path.startsWith('catalog')) return ['configuracoes'];
  if (path.startsWith('construtoras')) return ['construtoras'];
  if (path.startsWith('portal-proprietario')) return [];
  if (path.startsWith('portal-parceiros')) return [];
  if (path.startsWith('parcerias')) return ['parcerias'];
  if (path.startsWith('imoveis-usados')) return ['imoveisUsados', 'propostas'];
  if (
    path.startsWith('empreendimentos') ||
    path === 'imoveis' ||
    path.startsWith('imoveis/')
  ) {
    return ['imoveis', 'construtoras'];
  }
  if (path.startsWith('treinamento')) return ['treinamento'];
  if (path.startsWith('triagem')) return ['triagem'];
  if (path.startsWith('localidades')) return ['imoveis', 'construtoras'];
  if (
    path.startsWith('captacao/imoveis') ||
    (path.startsWith('captacao/proprietarios') && !path.includes('/portal'))
  ) {
    return ['imoveis'];
  }
  if (path.startsWith('captacao')) return ['captacao'];
  if (path.startsWith('locacao')) return ['locacao'];
  return [];
}

export type HttpPermissionVerb = 'view' | 'create' | 'edit' | 'delete';

export function httpPermissionVerb(method: string): HttpPermissionVerb | null {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return 'view';
  if (verb === 'POST') return 'create';
  if (verb === 'PUT' || verb === 'PATCH') return 'edit';
  if (verb === 'DELETE') return 'delete';
  return null;
}

/** Ação do método HTTP no módulo. `false` explícito no JSON bloqueia, mesmo com o cargo. */
export function hasModuleVerb(
  role: Role,
  stored: UserPermissions | null | undefined,
  moduleKey: string,
  verb: HttpPermissionVerb,
): boolean {
  if (moduleKey === 'conexoes' && verb !== 'view') return false;
  const key = `${moduleKey}.${verb}`;
  if (stored?.actions?.[key] === false) return false;
  const effective = effectivePermissions(role, stored);
  if (effective.actions[key] === true) return true;
  if (
    moduleKey === 'documentacao' &&
    stored?.modules?.documentacao === true
  ) {
    return true;
  }
  if (effective.actions[key] === false) return false;
  if (verb === 'view' && effective.modules[moduleKey] === true) return true;
  // Módulo salvo como ligado e verbo sem false explícito: a tela de
  // permissões mostra Criar/Editar/Excluir ligados nesse caso.
  return stored?.modules?.[moduleKey] === true;
}

export function requesterHasModuleVerb(
  requester: { role: Role; permissions?: UserPermissions | null },
  moduleKey: string,
  verb: HttpPermissionVerb,
): boolean {
  if (requester.role === Role.super_admin) return true;
  return hasModuleVerb(requester.role, requester.permissions, moduleKey, verb);
}

export function isSensitiveApiWrite(rawPath: string, method: string): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return false;
  const path = rawPath.split('?')[0].replace(/^\/+/, '').toLowerCase();
  return SENSITIVE_WRITE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}
