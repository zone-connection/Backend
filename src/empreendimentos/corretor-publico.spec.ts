import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  escolherCorretorPublico,
  slugifyCorretorPublico,
} from "./corretor-publico";

const maria = {
  name: "Maria Souza",
  codigo: "USR04",
  email: "maria@exemplo.com",
  phone: "81999990000",
  whatsapp: "81988887777",
  creci: "12345",
};

describe("corretor público", () => {
  it("coloca o nome e o código no slug", () => {
    assert.equal(slugifyCorretorPublico("Maria Souza", "USR04"), "maria-souza-usr04");
  });

  it("acha o corretor pelo slug com código", () => {
    const found = escolherCorretorPublico([maria], "maria-souza-usr04");
    assert.equal(found?.nome, "Maria Souza");
    assert.equal(found?.telefone, "81988887777");
    assert.equal(found?.email, "maria@exemplo.com");
  });

  it("aceita só o nome quando ele é único", () => {
    const found = escolherCorretorPublico([maria], "maria-souza");
    assert.equal(found?.slug, "maria-souza-usr04");
  });

  it("não escolhe quando dois corretores têm o mesmo nome", () => {
    const found = escolherCorretorPublico(
      [maria, { ...maria, codigo: "USR09", email: "outra@exemplo.com" }],
      "maria-souza",
    );
    assert.equal(found, null);
  });
});
