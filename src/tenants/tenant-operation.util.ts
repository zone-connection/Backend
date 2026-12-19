export const TENANT_OPERATION_KEYS = [
  'comercial',
  'captacao',
  'imoveisUsados',
  'locacao',
  'parcerias',
  'rh',
] as const;

export type TenantOperationKey = (typeof TENANT_OPERATION_KEYS)[number];

/** Comercial permanece o CRM atual. Novas operações nascem desligadas. */
export const TENANT_OPERATION_DEFAULTS: Record<TenantOperationKey, boolean> = {
  comercial: true,
  captacao: false,
  imoveisUsados: false,
  locacao: false,
  parcerias: false,
  rh: true,
};

export function isTenantOperationKey(key: string): key is TenantOperationKey {
  return (TENANT_OPERATION_KEYS as readonly string[]).includes(key);
}

export function isTenantOperationEnabled(
  modules: Record<string, boolean> | null | undefined,
  key: TenantOperationKey,
): boolean {
  if (key === 'imoveisUsados' || key === 'locacao' || key === 'parcerias') {
    return false;
  }
  if (typeof modules?.[key] === 'boolean') return modules[key] === true;
  return TENANT_OPERATION_DEFAULTS[key];
}

export function pickOperationModules(
  modules: Record<string, boolean> | null | undefined,
): Record<TenantOperationKey, boolean> {
  return {
    comercial: isTenantOperationEnabled(modules, 'comercial'),
    captacao: isTenantOperationEnabled(modules, 'captacao'),
    imoveisUsados: isTenantOperationEnabled(modules, 'imoveisUsados'),
    locacao: isTenantOperationEnabled(modules, 'locacao'),
    parcerias: isTenantOperationEnabled(modules, 'parcerias'),
    rh: isTenantOperationEnabled(modules, 'rh'),
  };
}

export function mergeOperationModules(
  current: Record<string, boolean>,
  patch: Partial<Record<TenantOperationKey, boolean>>,
): Record<string, boolean> {
  const next = { ...current };
  for (const key of TENANT_OPERATION_KEYS) {
    if (key === 'imoveisUsados' || key === 'locacao' || key === 'parcerias') {
      next[key] = false;
      continue;
    }
    if (typeof patch[key] === 'boolean') next[key] = patch[key]!;
  }
  return next;
}

/** Paths das operações (captação, usados, locação). */
export function operationModuleForApiPath(
  rawPath: string,
): TenantOperationKey | null {
  const path = rawPath
    .split('?')[0]
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/^api\//, '');
  // Imóvel pronto e proprietário pertencem ao catálogo de Imóveis.
  if (
    path.startsWith('captacao/imoveis') ||
    (path.startsWith('captacao/proprietarios') && !path.includes('/portal'))
  ) {
    return null;
  }
  if (path.startsWith('captacao')) return 'captacao';
  if (path.startsWith('imoveis-usados') || path.startsWith('imoveisusados')) {
    return 'imoveisUsados';
  }
  if (path.startsWith('locacao')) return 'locacao';
  if (path.startsWith('parcerias')) return 'parcerias';
  if (path.startsWith('rh')) return 'rh';
  return null;
}
