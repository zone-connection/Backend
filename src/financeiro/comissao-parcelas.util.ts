export type ParcelaRecebimentoInput = {
  percentual: number;
};

export type ParcelaRecebimento = {
  numero: number;
  percentual: number;
  valor: number;
};

export const MAX_PARCELAS_COMISSAO = 60;

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function roundPercent(value: number) {
  return Math.round(value * 10000) / 10000;
}

export function percentuaisIguaisParcelas(quantidade: number): number[] {
  const qtd = Math.max(1, Math.floor(quantidade) || 1);
  if (qtd === 1) return [100];
  const base = Math.floor(10000 / qtd) / 100;
  const percentuais = Array.from({ length: qtd }, () => base);
  const somaParcial = roundPercent(base * (qtd - 1));
  percentuais[qtd - 1] = roundPercent(100 - somaParcial);
  return percentuais;
}

export function valoresDasParcelas(
  total: number,
  percentuais: number[],
): number[] {
  if (percentuais.length === 0) return [];
  const valores = percentuais.map((percentual) =>
    roundMoney((total * percentual) / 100),
  );
  const somaAnterior = valores
    .slice(0, -1)
    .reduce((acc, valor) => roundMoney(acc + valor), 0);
  valores[valores.length - 1] = roundMoney(total - somaAnterior);
  return valores;
}

export function montarParcelasRecebimento(
  total: number,
  percentuais: number[],
): ParcelaRecebimento[] {
  const valores = valoresDasParcelas(total, percentuais);
  return percentuais.map((percentual, index) => ({
    numero: index + 1,
    percentual: roundPercent(percentual),
    valor: valores[index] ?? 0,
  }));
}

export function validarParcelasRecebimento(
  quantidadeParcelas: number | undefined,
  parcelas: ParcelaRecebimentoInput[] | undefined,
  options?: { allowIncomplete?: boolean },
): { ok: true; percentuais: number[] } | { ok: false; message: string } {
  const quantidadeInformada =
    quantidadeParcelas == null ? undefined : Number(quantidadeParcelas);
  const lista = parcelas ?? [];
  const quantidade =
    quantidadeInformada ?? (lista.length > 0 ? lista.length : 1);

  if (!Number.isInteger(quantidade) || quantidade < 1) {
    return { ok: false, message: "Informe a quantidade de parcelas." };
  }
  if (quantidade > MAX_PARCELAS_COMISSAO) {
    return {
      ok: false,
      message: `A comissão pode ser recebida em no máximo ${MAX_PARCELAS_COMISSAO} parcelas.`,
    };
  }
  if (quantidade === 1) {
    return { ok: true, percentuais: [100] };
  }
  if (lista.length === 0 && options?.allowIncomplete) {
    return { ok: true, percentuais: percentuaisIguaisParcelas(quantidade) };
  }
  if (lista.length !== quantidade) {
    return {
      ok: false,
      message: "Informe o percentual de cada parcela do recebimento.",
    };
  }

  const percentuais = lista.map((parcela) => Number(parcela.percentual));
  if (
    percentuais.some(
      (percentual) =>
        !Number.isFinite(percentual) || percentual <= 0 || percentual > 100,
    )
  ) {
    return {
      ok: false,
      message: "Cada parcela precisa ter um percentual maior que 0 e até 100.",
    };
  }
  const soma = percentuais.reduce((acc, percentual) => acc + percentual, 0);
  if (Math.abs(soma - 100) > 0.0001) {
    if (options?.allowIncomplete) {
      return { ok: true, percentuais };
    }
    return {
      ok: false,
      message: "Os percentuais das parcelas devem somar exatamente 100%.",
    };
  }
  return { ok: true, percentuais: percentuais.map(roundPercent) };
}

export function ratearValorPelasParcelas(
  valor: number,
  percentuais: number[],
): number[] {
  return valoresDasParcelas(valor, percentuais);
}

export function rotuloParcelaTitulo(numero: number, total: number): string {
  return total > 1 ? `${numero}/${total}` : "";
}

export function numeroDaParcelaTitulo(
  parcela: string | null | undefined,
): number {
  const raw = (parcela ?? "").trim();
  if (!raw) return 1;
  const numero = Number(raw.split("/")[0]);
  return Number.isInteger(numero) && numero > 0 ? numero : 1;
}

export function addMonthsIsoDate(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function vencimentoPadraoParcela(
  baseIso: string | null | undefined,
  index: number,
): string | null {
  if (!baseIso) return null;
  return addMonthsIsoDate(baseIso.slice(0, 10), index);
}

export type TituloParcelaResumo = {
  tipo: string;
  parcela?: string | null;
  status: string;
  dataPagamento?: string | Date | null;
};

export type StatusParcelaComissao = "pendente" | "atrasado" | "paga";

export function statusDaParcelaComissao(
  titulos: TituloParcelaResumo[],
  numero: number,
  total: number,
  hojeIso: string,
  vencimentoIso?: string | null,
): {
  status: StatusParcelaComissao;
  dataPagamento: string | null;
} {
  const rotulo = rotuloParcelaTitulo(numero, total);
  const receberExatos = titulos.filter(
    (titulo) => titulo.tipo === "receber" && (titulo.parcela ?? "") === rotulo,
  );
  const receber =
    receberExatos.length > 0
      ? receberExatos
      : titulos.filter((titulo) => {
          if (titulo.tipo !== "receber") return false;
          const parcela = titulo.parcela ?? "";
          if (numero === 1 && parcela === "") return true;
          return (
            parcela.includes("/") &&
            numeroDaParcelaTitulo(parcela) === numero &&
            !titulos.some(
              (outro) =>
                outro.tipo === "receber" && (outro.parcela ?? "") === rotulo,
            )
          );
        });
  if (receber.length === 0) {
    return { status: "pendente", dataPagamento: null };
  }
  const pagos = receber.filter((titulo) => titulo.status === "pago");
  if (pagos.length === receber.length) {
    const datas = pagos
      .map((titulo) =>
        titulo.dataPagamento ? String(titulo.dataPagamento).slice(0, 10) : null,
      )
      .filter((value): value is string => Boolean(value))
      .sort();
    return {
      status: "paga",
      dataPagamento: datas[datas.length - 1] ?? null,
    };
  }
  const atrasada =
    receber.some((titulo) => titulo.status === "atrasado") ||
    Boolean(vencimentoIso && vencimentoIso.slice(0, 10) < hojeIso);
  return {
    status: atrasada ? "atrasado" : "pendente",
    dataPagamento: null,
  };
}
