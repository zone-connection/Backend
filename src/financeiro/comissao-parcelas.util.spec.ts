import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  montarParcelasRecebimento,
  percentuaisIguaisParcelas,
  numeroDaParcelaTitulo,
  statusDaParcelaComissao,
  validarParcelasRecebimento,
  valoresDasParcelas,
  vencimentoPadraoParcela,
} from "./comissao-parcelas.util";

describe("parcelas de recebimento da comissão", () => {
  it("calcula 60% e 40% sobre a comissão total", () => {
    assert.deepEqual(valoresDasParcelas(20000, [60, 40]), [12000, 8000]);
    assert.deepEqual(montarParcelasRecebimento(20000, [60, 40]), [
      { numero: 1, percentual: 60, valor: 12000 },
      { numero: 2, percentual: 40, valor: 8000 },
    ]);
  });

  it("joga o centavo residual na última parcela", () => {
    assert.deepEqual(
      valoresDasParcelas(100, [33.33, 33.33, 33.34]),
      [33.33, 33.33, 33.34],
    );
    assert.deepEqual(percentuaisIguaisParcelas(3), [33.33, 33.33, 33.34]);
  });

  it("trata uma parcela como 100% do recebimento", () => {
    assert.deepEqual(validarParcelasRecebimento(1, [{ percentual: 40 }]), {
      ok: true,
      percentuais: [100],
    });
  });

  it("recusa soma diferente de 100% e parcela incompleta", () => {
    assert.equal(
      validarParcelasRecebimento(2, [{ percentual: 60 }, { percentual: 30 }])
        .ok,
      false,
    );
    assert.equal(
      validarParcelasRecebimento(2, [{ percentual: 100 }]).ok,
      false,
    );
    assert.equal(
      validarParcelasRecebimento(2, [{ percentual: 60 }, { percentual: 40 }])
        .ok,
      true,
    );
  });

  it("gera vencimento mensal a partir da primeira parcela", () => {
    assert.equal(vencimentoPadraoParcela("2027-01-10", 0), "2027-01-10");
    assert.equal(vencimentoPadraoParcela("2027-01-10", 1), "2027-02-10");
    assert.equal(vencimentoPadraoParcela("2027-01-10", 2), "2027-03-10");
  });

  it("marca a parcela paga só quando os títulos a receber dela estão pagos", () => {
    const titulos = [
      {
        tipo: "receber",
        parcela: "1/2",
        status: "pago",
        dataPagamento: "2027-01-12",
      },
      { tipo: "receber", parcela: "2/2", status: "aberto" },
      { tipo: "pagar", parcela: "", status: "aberto" },
    ];
    assert.deepEqual(
      statusDaParcelaComissao(titulos, 1, 2, "2027-01-15", "2027-01-10"),
      { status: "paga", dataPagamento: "2027-01-12" },
    );
    assert.deepEqual(
      statusDaParcelaComissao(titulos, 2, 2, "2027-01-15", "2027-02-10"),
      { status: "pendente", dataPagamento: null },
    );
  });

  it("mantém a data de pagamento do título antigo ao parcelar", () => {
    assert.equal(numeroDaParcelaTitulo(""), 1);
    assert.equal(numeroDaParcelaTitulo("1/3"), 1);
    const titulos = [
      {
        tipo: "receber",
        parcela: "",
        status: "pago",
        dataPagamento: "2026-12-20",
      },
    ];
    assert.deepEqual(
      statusDaParcelaComissao(titulos, 1, 2, "2026-12-29", "2026-12-29"),
      { status: "paga", dataPagamento: "2026-12-20" },
    );
    assert.deepEqual(
      statusDaParcelaComissao(titulos, 2, 2, "2026-12-29", "2027-01-29"),
      { status: "pendente", dataPagamento: null },
    );
  });
});
