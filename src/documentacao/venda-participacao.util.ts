export type PapelParticipacao = 'corretor' | 'gerente';

export type ParticipanteVendaInput = {
  userId: string;
  papel: PapelParticipacao;
  percentualVgv: number;
};

export type FatiaComissaoInput = {
  userId: string;
  papel: PapelParticipacao;
  percentual: number;
};

export function somaPercentuais(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

export function validarParticipantesVenda(
  participantes: ParticipanteVendaInput[],
): string | null {
  if (participantes.length === 0) {
    return 'Informe os participantes da venda.';
  }
  const ids = new Set<string>();
  for (const item of participantes) {
    if (!item.userId) return 'Participante inválido.';
    if (item.papel !== 'corretor' && item.papel !== 'gerente') {
      return 'Papel do participante inválido.';
    }
    if (!Number.isFinite(item.percentualVgv) || item.percentualVgv <= 0) {
      return 'O percentual de VGV deve ser maior que zero.';
    }
    if (ids.has(item.userId)) {
      return 'A mesma pessoa não pode entrar duas vezes na venda.';
    }
    ids.add(item.userId);
  }
  if (Math.abs(somaPercentuais(participantes.map((item) => item.percentualVgv)) - 100) > 0.001) {
    return 'Os percentuais de VGV devem somar 100%.';
  }
  return null;
}

export function principaisDaParticipacao(participantes: ParticipanteVendaInput[]) {
  const principal = (papel: PapelParticipacao) =>
    [...participantes]
      .filter((item) => item.papel === papel)
      .sort((a, b) => b.percentualVgv - a.percentualVgv)[0]?.userId ?? null;
  return {
    corretorId: principal('corretor'),
    gerenteId: principal('gerente'),
  };
}

export function fatiaVgv(vgv: number | null | undefined, percentual: number) {
  const base = Number(vgv ?? 0);
  if (!Number.isFinite(base) || base === 0) return 0;
  return Math.round(((base * percentual) / 100) * 100) / 100;
}

export function validarFatiasComissao(fatias: FatiaComissaoInput[]): string | null {
  if (fatias.length === 0) return 'Informe o percentual de cada participante.';
  const ids = new Set<string>();
  for (const item of fatias) {
    if (!item.userId) return 'Participante da comissão inválido.';
    if (item.papel !== 'corretor' && item.papel !== 'gerente') {
      return 'Papel da comissão inválido.';
    }
    if (!Number.isFinite(item.percentual) || item.percentual < 0 || item.percentual > 100) {
      return 'Os percentuais devem estar entre 0 e 100.';
    }
    if (ids.has(item.userId)) {
      return 'A mesma pessoa não pode receber duas fatias.';
    }
    ids.add(item.userId);
  }
  return null;
}

export function somarFatiasPorPapel(fatias: FatiaComissaoInput[]) {
  return {
    percentualCorretor: somaPercentuais(
      fatias.filter((item) => item.papel === 'corretor').map((item) => item.percentual),
    ),
    percentualGerente: somaPercentuais(
      fatias.filter((item) => item.papel === 'gerente').map((item) => item.percentual),
    ),
  };
}

export function papelTituloParticipante(
  papel: PapelParticipacao,
  userId: string,
  principalId: string | null | undefined,
) {
  if (principalId && userId === principalId) return papel;
  return `${papel}:${userId}`;
}

export function papelComissaoBase(papel: string | null | undefined) {
  if (!papel) return '';
  if (papel === 'corretor' || papel.startsWith('corretor:')) return 'corretor';
  if (papel === 'gerente' || papel.startsWith('gerente:')) return 'gerente';
  return papel;
}

export function vgvCreditadoParaUsuarios(
  doc: {
    vgv: number | null | undefined;
    corretorId: string | null | undefined;
    gerenteId?: string | null;
    leadCorretorId?: string | null;
    participantes?: Array<{ userId: string; percentualVgv: number | string }>;
  },
  userIds: string[] | null,
) {
  const vgv = Number(doc.vgv ?? 0);
  if (!Number.isFinite(vgv) || vgv === 0) return 0;
  if (!userIds) return vgv;
  const ids = new Set(userIds);
  if (doc.participantes && doc.participantes.length > 0) {
    return doc.participantes
      .filter((item) => ids.has(item.userId))
      .reduce(
        (total, item) => total + fatiaVgv(vgv, Number(item.percentualVgv)),
        0,
      );
  }
  const credited = doc.corretorId ?? doc.leadCorretorId ?? null;
  if (credited && ids.has(credited)) return vgv;
  if (doc.gerenteId && ids.has(doc.gerenteId)) return vgv;
  return 0;
}
