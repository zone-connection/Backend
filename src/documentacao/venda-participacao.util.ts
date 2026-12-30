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

export function vendaComUmaEquipe(
  participantes: Array<{ papel: string }>,
) {
  const corretores = participantes.filter((item) => item.papel !== 'gerente').length;
  const gerentes = participantes.filter((item) => item.papel === 'gerente').length;
  return corretores <= 1 && gerentes <= 1;
}

function dividirPercentual(total: number, quantidade: number) {
  if (quantidade <= 0) return [];
  const partes = Array.from({ length: quantidade }, () =>
    Math.floor((total / quantidade) * 100) / 100,
  );
  const usado = partes.slice(0, -1).reduce((soma, valor) => soma + valor, 0);
  partes[quantidade - 1] = Math.round((total - usado) * 100) / 100;
  return partes;
}

export function percentuaisPadraoVgv(
  participantes: Array<{ papel: PapelParticipacao }>,
) {
  if (participantes.length === 0) return [];
  if (vendaComUmaEquipe(participantes)) {
    return participantes.map(() => 100);
  }
  const corretores = participantes.filter((item) => item.papel === 'corretor').length;
  const gerentes = participantes.filter((item) => item.papel === 'gerente').length;
  const poolCorretor = corretores > 0 && gerentes > 0 ? 50 : 100;
  const poolGerente = corretores > 0 && gerentes > 0 ? 50 : 100;
  const fatiasCorretor = dividirPercentual(poolCorretor, corretores);
  const fatiasGerente = dividirPercentual(poolGerente, gerentes);
  let indiceCorretor = 0;
  let indiceGerente = 0;
  return participantes.map((item) =>
    item.papel === 'gerente'
      ? fatiasGerente[indiceGerente++]
      : fatiasCorretor[indiceCorretor++],
  );
}

export function normalizarParticipantesVenda(
  participantes: ParticipanteVendaInput[],
): ParticipanteVendaInput[] {
  if (!vendaComUmaEquipe(participantes)) return participantes;
  return participantes.map((item) => ({ ...item, percentualVgv: 100 }));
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
  if (vendaComUmaEquipe(participantes)) {
    if (participantes.some((item) => Math.abs(item.percentualVgv - 100) > 0.001)) {
      return 'Na mesma equipe, cada participante fica com 100% do VGV.';
    }
    return null;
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

function distribuirPercentual(total: number, pesos: number[]) {
  if (pesos.length === 0) return [];
  const pesosUsados = pesos.some((peso) => peso > 0) ? pesos : pesos.map(() => 1);
  const somaPesos = pesosUsados.reduce((soma, peso) => soma + peso, 0);
  const partes = pesosUsados.map(
    (peso) => Math.round(((total * peso) / somaPesos) * 10000) / 10000,
  );
  const usado = partes.slice(0, -1).reduce((soma, valor) => soma + valor, 0);
  partes[partes.length - 1] = Math.round((total - usado) * 10000) / 10000;
  return partes;
}

export function fatiasDaComissaoPelosParticipantes(
  participantes: Array<{
    userId: string;
    papel: PapelParticipacao;
    percentualVgv: number;
  }>,
  percentualCorretor: number,
  percentualGerente: number,
): FatiaComissaoInput[] {
  const fatiasDoPapel = (
    papel: PapelParticipacao,
    total: number,
  ): FatiaComissaoInput[] => {
    const pessoas = participantes.filter((item) => item.papel === papel);
    const partes = distribuirPercentual(
      total,
      pessoas.map((item) => Number(item.percentualVgv) || 0),
    );
    return pessoas.map((item, index) => ({
      userId: item.userId,
      papel,
      percentual: partes[index] ?? 0,
    }));
  };
  return [
    ...fatiasDoPapel('corretor', percentualCorretor),
    ...fatiasDoPapel('gerente', percentualGerente),
  ];
}

export function comissaoDesatualizadaPelosParticipantes(
  participantes: Array<{
    userId: string;
    papel: PapelParticipacao;
    percentualVgv: number;
  }>,
  fatias: Array<{ userId: string; papel: string; percentual: number }>,
  percentualCorretor: number,
  percentualGerente: number,
) {
  const esperadas = fatiasDaComissaoPelosParticipantes(
    participantes,
    percentualCorretor,
    percentualGerente,
  );
  if (esperadas.length !== fatias.length) return true;
  return esperadas.some(
    (esperada) =>
      !fatias.some(
        (fatia) => fatia.userId === esperada.userId && fatia.papel === esperada.papel,
      ),
  );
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
    participantes?: Array<{
      userId: string;
      percentualVgv: number | string;
      papel?: string;
    }>;
  },
  userIds: string[] | null,
) {
  const vgv = Number(doc.vgv ?? 0);
  if (!Number.isFinite(vgv) || vgv === 0) return 0;
  if (!userIds) return vgv;
  const ids = new Set(userIds);
  if (doc.participantes && doc.participantes.length > 0) {
    const participantes = doc.participantes;
    const matched = participantes.filter((item) => ids.has(item.userId));
    if (matched.length === 0) return 0;
    const papeisConhecidos = participantes.every((item) => Boolean(item.papel));
    if (
      papeisConhecidos &&
      vendaComUmaEquipe(
        participantes.map((item) => ({ papel: item.papel as string })),
      )
    ) {
      return vgv;
    }
    const creditado = matched.reduce(
      (total, item) => total + fatiaVgv(vgv, Number(item.percentualVgv)),
      0,
    );
    return Math.min(vgv, creditado);
  }
  const credited = doc.corretorId ?? doc.leadCorretorId ?? null;
  if (credited && ids.has(credited)) return vgv;
  if (doc.gerenteId && ids.has(doc.gerenteId)) return vgv;
  return 0;
}
