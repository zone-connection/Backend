import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma, PropostaStatus, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { TeamScopeService } from "../equipes/team-scope.service";
import { AuthenticatedUser } from "../common/types/authenticated-user";
import { requireTenantId } from "../common/utils/tenant";
import { requesterHasModuleVerb } from "../common/utils/user-permissions";
import { applyPlanoModules } from "../tenants/tenant-plan";
import { prismaTableOrderBy } from "../common/utils/table-sort";
import { CreatePropostaDto } from "./dto/create-proposta.dto";
import { UpdatePropostaDto } from "./dto/update-proposta.dto";
import { QueryPropostaDto } from "./dto/query-proposta.dto";
import { QueryPropostasVinculadasDto } from "./dto/query-propostas-vinculadas.dto";
import { PropostaHistoricoService } from "./proposta-historico.service";

const userMini = { select: { id: true, name: true } } as const;

function normalizarIntercaladasTipo(value?: string | null) {
  if (value === "semestrais" || value === "trimestrais" || value === "anuais") {
    return value;
  }
  return "";
}

const propostaSelect = {
  id: true,
  codigo: true,
  leadId: true,
  clienteNome: true,
  clienteTelefone: true,
  clienteCpf: true,
  clienteRg: true,
  clienteRgOrgaoEmissor: true,
  clienteDataNascimento: true,
  clienteNacionalidade: true,
  clienteEstadoCivil: true,
  clienteRegimeBens: true,
  clienteDataCasamento: true,
  clienteNomePai: true,
  clienteNomeMae: true,
  clienteRenda: true,
  clienteTelefoneFixo: true,
  clienteEmail: true,
  clienteEnderecoResidencial: true,
  clienteBairroResidencial: true,
  clienteCidadeResidencial: true,
  clienteUfResidencial: true,
  clienteCepResidencial: true,
  clienteCobrancaResidencial: true,
  clienteEmpregador: true,
  clienteProfissao: true,
  clienteEnderecoComercial: true,
  clienteBairroComercial: true,
  clienteCidadeComercial: true,
  clienteUfComercial: true,
  clienteCepComercial: true,
  clienteCobrancaComercial: true,
  clienteSite: true,
  clienteTelefoneComercial1: true,
  clienteTelefoneComercial2: true,
  construtoraId: true,
  empreendimentoId: true,
  unidade: true,
  corretorId: true,
  autorId: true,
  valor: true,
  entrada: true,
  sinais: true,
  sinaisDatas: true,
  sinaisNomes: true,
  intercaladasDatas: true,
  preChavesDatas: true,
  posChavesDatas: true,
  apartado: true,
  preChaves: true,
  posChaves: true,
  intercaladas: true,
  intercaladasTipo: true,
  fgts: true,
  moraBem: true,
  mcmv: true,
  parcelaCaixa: true,
  financiamento: true,
  desconto: true,
  itbi: true,
  itbiGratis: true,
  registro: true,
  registroGratis: true,
  tac: true,
  incc: true,
  evolucaoParcelas: true,
  evolucaoInicial: true,
  evolucaoFinal: true,
  status: true,
  validade: true,
  enviadaEm: true,
  origemPublica: true,
  compradorToken: true,
  aceitaEm: true,
  visualizadaNoPortalEm: true,
  observacao: true,
  createdAt: true,
  updatedAt: true,
  autor: userMini,
  corretor: userMini,
  construtora: { select: { id: true, nome: true, cor: true } },
  empreendimento: { select: { id: true, nome: true, cidade: true } },
  lead: {
    select: {
      id: true,
      tipo: true,
      nome: true,
      telefone: true,
      corretorId: true,
      equipe: { select: { id: true, name: true } },
    },
  },
  vinculos: {
    where: { removidoEm: null },
    select: {
      id: true,
      imovelId: true,
      empreendimentoId: true,
      proprietario: { select: { id: true, nome: true } },
      imovel: {
        select: {
          id: true,
          logradouro: true,
          numero: true,
          bairro: true,
          cidade: true,
        },
      },
      empreendimento: { select: { id: true, nome: true, cidade: true } },
    },
  },
} as const;

function parseOptionalDate(value?: string | null): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  return new Date(value);
}

const clienteTextFields = [
  "clienteCpf",
  "clienteRg",
  "clienteRgOrgaoEmissor",
  "clienteNacionalidade",
  "clienteEstadoCivil",
  "clienteRegimeBens",
  "clienteNomePai",
  "clienteNomeMae",
  "clienteTelefoneFixo",
  "clienteEmail",
  "clienteEnderecoResidencial",
  "clienteBairroResidencial",
  "clienteCidadeResidencial",
  "clienteUfResidencial",
  "clienteCepResidencial",
  "clienteEmpregador",
  "clienteProfissao",
  "clienteEnderecoComercial",
  "clienteBairroComercial",
  "clienteCidadeComercial",
  "clienteUfComercial",
  "clienteCepComercial",
  "clienteSite",
  "clienteTelefoneComercial1",
  "clienteTelefoneComercial2",
] as const;

function clienteDados(
  dto: CreatePropostaDto | UpdatePropostaDto,
  includeEmpty: boolean,
): Partial<Prisma.PropostaUncheckedCreateInput> {
  const data: Record<string, unknown> = {};
  const input = dto as Record<string, unknown>;

  for (const field of clienteTextFields) {
    if (includeEmpty || input[field] !== undefined) {
      data[field] =
        typeof input[field] === "string" && input[field].trim()
          ? input[field].trim()
          : null;
    }
  }

  for (const field of ["clienteDataNascimento", "clienteDataCasamento"]) {
    if (includeEmpty || input[field] !== undefined) {
      data[field] = parseOptionalDate(input[field] as string | null);
    }
  }

  for (const field of [
    "clienteRenda",
    "clienteCobrancaResidencial",
    "clienteCobrancaComercial",
  ]) {
    if (includeEmpty || input[field] !== undefined) data[field] = input[field];
  }

  return data as Partial<Prisma.PropostaUncheckedCreateInput>;
}

@Injectable()
export class PropostasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamScope: TeamScopeService,
    private readonly historico: PropostaHistoricoService,
  ) {}

  async list(query: QueryPropostaDto, requester: AuthenticatedUser) {
    await this.assertModuloPropostas(requester);
    const tenantId = requireTenantId(requester);
    const where: Prisma.PropostaWhereInput = { tenantId };

    if (this.isPropostaIndividual(requester.role)) {
      where.OR = [
        { corretorId: requester.id },
        { autorId: requester.id },
      ];
    } else if (requester.role === Role.gerente) {
      const ids = await this.idsDaEquipe(requester);
      where.OR = [
        { autorId: { in: ids } },
        { corretorId: { in: ids } },
      ];
    }

    if (query.corretorId) {
      const allowed = await this.teamScope.canAccessCorretor(
        requester,
        query.corretorId,
      );
      if (!allowed) return [];
      where.corretorId = query.corretorId;
    }

    if (query.status) where.status = query.status;

    try {
      return await this.prisma.proposta.findMany({
        where,
        select: propostaSelect,
        orderBy: prismaTableOrderBy(query.sort, "clienteNome"),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2021" || error.code === "P2022")
      ) {
        return [];
      }
      throw error;
    }
  }

  async buscarCep(cep: string, requester: AuthenticatedUser) {
    requireTenantId(requester);
    const digits = cep.replace(/\D/g, "");
    if (digits.length !== 8) {
      throw new BadRequestException("Informe um CEP com 8 dígitos.");
    }

    try {
      const response = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException(
          "Não foi possível consultar o CEP agora.",
        );
      }
      const result = (await response.json()) as {
        erro?: boolean;
        cep?: string;
        logradouro?: string;
        complemento?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (result.erro) {
        throw new NotFoundException("CEP não encontrado.");
      }
      return {
        cep: result.cep ?? digits,
        endereco: result.logradouro ?? "",
        complemento: result.complemento ?? "",
        bairro: result.bairro ?? "",
        cidade: result.localidade ?? "",
        uf: result.uf ?? "",
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw new ServiceUnavailableException(
        "Não foi possível consultar o CEP agora.",
      );
    }
  }

  async findOne(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const item = await this.prisma.proposta.findFirst({
      where: { id, tenantId },
      select: propostaSelect,
    });
    if (!item) throw new NotFoundException("Proposta não encontrada.");
    await this.ensureAccessible(item, requester);
    return item;
  }

  async listVinculadas(
    query: QueryPropostasVinculadasDto,
    requester: AuthenticatedUser,
  ) {
    await this.assertModuloPropostas(requester);
    if (
      requester.role !== Role.admin &&
      requester.role !== Role.gerente &&
      requester.role !== Role.super_admin
    ) {
      throw new ForbiddenException(
        "Apenas gestores podem ver as propostas deste imóvel ou empreendimento.",
      );
    }
    const tenantId = requireTenantId(requester);
    const empreendimentoId = query.empreendimentoId || null;
    const imovelId = query.imovelId || null;
    if (Boolean(empreendimentoId) === Boolean(imovelId)) {
      throw new BadRequestException(
        "Informe um imóvel ou um empreendimento.",
      );
    }

    const where: Prisma.PropostaWhereInput = { tenantId };
    if (imovelId) {
      where.vinculos = { some: { imovelId, removidoEm: null } };
    } else if (empreendimentoId) {
      where.OR = [
        { empreendimentoId },
        {
          vinculos: {
            some: { empreendimentoId, removidoEm: null },
          },
        },
      ];
    }

    return this.prisma.proposta.findMany({
      where,
      select: propostaSelect,
      orderBy: { createdAt: "desc" },
    });
  }

  async create(dto: CreatePropostaDto, requester: AuthenticatedUser) {
    await this.assertModuloPropostas(requester);
    if (!requesterHasModuleVerb(requester, "propostas", "create")) {
      throw new ForbiddenException("Você não tem permissão para criar propostas.");
    }
    const tenantId = requireTenantId(requester);
    const individual = this.isPropostaIndividual(requester.role);

    let clienteNome = dto.clienteNome.trim();
    let clienteTelefone = dto.clienteTelefone?.trim() || null;
    let corretorId = individual ? requester.id : dto.corretorId || null;
    let construtoraId = dto.construtoraId || null;
    let empreendimentoId = dto.empreendimentoId || null;

    if (dto.leadId) {
      const lead = await this.ensureLeadAccessible(dto.leadId, requester);
      if (
        individual &&
        lead.corretorId &&
        lead.corretorId !== requester.id
      ) {
        throw new ForbiddenException(
          "A proposta só pode ser criada para os seus leads e clientes.",
        );
      }
      clienteNome = lead.nome;
      clienteTelefone = lead.telefone || clienteTelefone;
      corretorId = individual ? requester.id : corretorId || lead.corretorId;
      construtoraId = construtoraId || lead.construtoraId;
      empreendimentoId = empreendimentoId || lead.empreendimentoId;
      if (!construtoraId || !empreendimentoId) {
        const doc = await this.prisma.documentacao.findFirst({
          where: { tenantId, leadId: dto.leadId },
          orderBy: { updatedAt: "desc" },
          select: { construtoraId: true, empreendimentoId: true },
        });
        construtoraId = construtoraId || doc?.construtoraId || null;
        empreendimentoId = empreendimentoId || doc?.empreendimentoId || null;
      }
    }

    if (corretorId) {
      const allowed = await this.teamScope.canAccessCorretor(
        requester,
        corretorId,
      );
      if (!allowed) {
        throw new ForbiddenException("Corretor fora do seu escopo.");
      }
    }

    const status = dto.status ?? PropostaStatus.rascunho;
    const codigo = await this.nextCodigo(tenantId);

    const criada = await this.prisma.proposta.create({
      data: {
        tenantId,
        codigo,
        leadId: dto.leadId || null,
        clienteNome,
        clienteTelefone,
        ...clienteDados(dto, true),
        construtoraId,
        empreendimentoId,
        unidade: dto.unidade?.trim() || null,
        corretorId,
        autorId: requester.id,
        valor: dto.valor,
        entrada: dto.entrada ?? null,
        sinais: dto.sinais ?? [],
        sinaisDatas: dto.sinaisDatas ?? [],
        sinaisNomes: dto.sinaisNomes ?? [],
        intercaladasDatas: dto.intercaladasDatas ?? [],
        preChavesDatas: dto.preChavesDatas ?? [],
        posChavesDatas: dto.posChavesDatas ?? [],
        apartado: dto.apartado ?? null,
        preChaves: dto.preChaves ?? [],
        posChaves: dto.posChaves ?? [],
        intercaladas: dto.intercaladas ?? [],
        intercaladasTipo: normalizarIntercaladasTipo(dto.intercaladasTipo),
        fgts: dto.fgts ?? null,
        moraBem: dto.moraBem ?? null,
        mcmv: dto.mcmv ?? null,
        parcelaCaixa: dto.parcelaCaixa ?? null,
        financiamento: dto.financiamento ?? null,
        desconto: dto.desconto ?? null,
        itbi: dto.itbi ?? null,
        itbiGratis: dto.itbiGratis ?? false,
        registro: dto.registro ?? null,
        registroGratis: dto.registroGratis ?? false,
        tac: dto.tac ?? null,
        incc: dto.incc ?? null,
        evolucaoParcelas: dto.evolucaoParcelas ?? null,
        evolucaoInicial: dto.evolucaoInicial ?? null,
        evolucaoFinal: dto.evolucaoFinal ?? null,
        status,
        validade: parseOptionalDate(dto.validade) ?? null,
        enviadaEm:
          status === PropostaStatus.enviada ||
          status === PropostaStatus.negociacao ||
          status === PropostaStatus.aceita
            ? new Date()
            : null,
        observacao: dto.observacao?.trim() || null,
      },
      select: propostaSelect,
    });
    await this.garantirVinculo(tenantId, criada.id, empreendimentoId, requester);
    await this.registrarStatus(tenantId, criada.id, status, requester);
    return criada;
  }

  async update(
    id: string,
    dto: UpdatePropostaDto,
    requester: AuthenticatedUser,
  ) {
    if (!requesterHasModuleVerb(requester, "propostas", "edit")) {
      throw new ForbiddenException("Você não tem permissão para editar propostas.");
    }
    const tenantId = requireTenantId(requester);
    const existing = await this.prisma.proposta.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        autorId: true,
        corretorId: true,
        leadId: true,
        status: true,
        enviadaEm: true,
        origemPublica: true,
      },
    });
    if (!existing) throw new NotFoundException("Proposta não encontrada.");
    await this.ensureAccessible(existing, requester);

    const data: Prisma.PropostaUpdateInput = {};
    if (dto.clienteNome !== undefined)
      data.clienteNome = dto.clienteNome.trim();
    if (dto.clienteTelefone !== undefined) {
      data.clienteTelefone = dto.clienteTelefone?.trim() || null;
    }
    Object.assign(data, clienteDados(dto, false));
    if (dto.unidade !== undefined) data.unidade = dto.unidade?.trim() || null;
    if (dto.valor !== undefined) data.valor = dto.valor;
    if (dto.entrada !== undefined) data.entrada = dto.entrada;
    if (dto.sinais !== undefined) data.sinais = dto.sinais;
    if (dto.sinaisDatas !== undefined) data.sinaisDatas = dto.sinaisDatas;
    if (dto.sinaisNomes !== undefined) data.sinaisNomes = dto.sinaisNomes;
    if (dto.intercaladasDatas !== undefined)
      data.intercaladasDatas = dto.intercaladasDatas;
    if (dto.preChavesDatas !== undefined)
      data.preChavesDatas = dto.preChavesDatas;
    if (dto.posChavesDatas !== undefined)
      data.posChavesDatas = dto.posChavesDatas;
    if (dto.apartado !== undefined) data.apartado = dto.apartado;
    if (dto.preChaves !== undefined) data.preChaves = dto.preChaves;
    if (dto.posChaves !== undefined) data.posChaves = dto.posChaves;
    if (dto.intercaladas !== undefined) data.intercaladas = dto.intercaladas;
    if (dto.intercaladasTipo !== undefined) {
      data.intercaladasTipo = normalizarIntercaladasTipo(dto.intercaladasTipo);
    }
    if (dto.fgts !== undefined) data.fgts = dto.fgts;
    if (dto.moraBem !== undefined) data.moraBem = dto.moraBem;
    if (dto.mcmv !== undefined) data.mcmv = dto.mcmv;
    if (dto.parcelaCaixa !== undefined) data.parcelaCaixa = dto.parcelaCaixa;
    if (dto.financiamento !== undefined) data.financiamento = dto.financiamento;
    if (dto.desconto !== undefined) data.desconto = dto.desconto;
    if (dto.itbiGratis !== undefined) data.itbiGratis = dto.itbiGratis;
    if (dto.itbi !== undefined) data.itbi = dto.itbi;
    if (dto.registroGratis !== undefined) data.registroGratis = dto.registroGratis;
    if (dto.registro !== undefined) data.registro = dto.registro;
    if (dto.tac !== undefined) data.tac = dto.tac;
    if (dto.incc !== undefined) data.incc = dto.incc;
    if (dto.evolucaoParcelas !== undefined) {
      data.evolucaoParcelas = dto.evolucaoParcelas;
    }
    if (dto.evolucaoInicial !== undefined) {
      data.evolucaoInicial = dto.evolucaoInicial;
    }
    if (dto.evolucaoFinal !== undefined) data.evolucaoFinal = dto.evolucaoFinal;
    if (dto.observacao !== undefined) {
      data.observacao = dto.observacao?.trim() || null;
    }
    if (dto.validade !== undefined) {
      data.validade = parseOptionalDate(dto.validade) ?? null;
    }
    if (dto.construtoraId !== undefined) {
      data.construtora = dto.construtoraId
        ? { connect: { id: dto.construtoraId } }
        : { disconnect: true };
    }
    if (dto.empreendimentoId !== undefined) {
      data.empreendimento = dto.empreendimentoId
        ? { connect: { id: dto.empreendimentoId } }
        : { disconnect: true };
    }
    if (dto.corretorId !== undefined) {
      if (this.isPropostaIndividual(requester.role)) {
        if (dto.corretorId && dto.corretorId !== requester.id) {
          throw new ForbiddenException(
            "A proposta permanece vinculada a você.",
          );
        }
        data.corretor = { connect: { id: requester.id } };
      } else if (dto.corretorId) {
        const allowed = await this.teamScope.canAccessCorretor(
          requester,
          dto.corretorId,
        );
        if (!allowed) {
          throw new ForbiddenException("Corretor fora do seu escopo.");
        }
        data.corretor = { connect: { id: dto.corretorId } };
      } else {
        data.corretor = { disconnect: true };
      }
    }
    if (dto.leadId !== undefined) {
      if (dto.leadId) {
        const lead = await this.ensureLeadAccessible(dto.leadId, requester);
        if (
          this.isPropostaIndividual(requester.role) &&
          lead.corretorId &&
          lead.corretorId !== requester.id
        ) {
          throw new ForbiddenException(
            "A proposta só pode ficar nos seus leads e clientes.",
          );
        }
        data.lead = { connect: { id: lead.id } };
        if (dto.clienteNome === undefined) data.clienteNome = lead.nome;
        if (dto.clienteTelefone === undefined) {
          data.clienteTelefone = lead.telefone;
        }
      } else {
        data.lead = { disconnect: true };
      }
    }
    if (dto.status !== undefined) {
      if (
        existing.origemPublica &&
        dto.status === PropostaStatus.aceita
      ) {
        throw new ForbiddenException(
          "O aceite desta proposta é feito pelo proprietário no portal.",
        );
      }
      data.status = dto.status;
      if (
        !existing.enviadaEm &&
        (dto.status === PropostaStatus.enviada ||
          dto.status === PropostaStatus.negociacao ||
          dto.status === PropostaStatus.aceita)
      ) {
        data.enviadaEm = new Date();
      }
    }

    const salva = await this.prisma.proposta.update({
      where: { id },
      data,
      select: propostaSelect,
    });
    if (dto.empreendimentoId) {
      await this.garantirVinculo(tenantId, id, dto.empreendimentoId, requester);
    }
    if (dto.status !== undefined && dto.status !== existing.status) {
      await this.registrarStatus(tenantId, id, dto.status, requester);
    }
    return salva;
  }

  private async garantirVinculo(
    tenantId: string,
    propostaId: string,
    empreendimentoId: string | null,
    requester: AuthenticatedUser,
  ) {
    if (!empreendimentoId) return;
    const imovel = await this.prisma.imovel.findFirst({
      where: { tenantId, empreendimentoId },
      select: { id: true, proprietarioId: true },
    });
    const ja = await this.prisma.propostaVinculo.findFirst({
      where: imovel
        ? { propostaId, imovelId: imovel.id, removidoEm: null }
        : { propostaId, empreendimentoId, removidoEm: null },
      select: { id: true },
    });
    if (ja) return;
    await this.prisma.propostaVinculo.create({
      data: {
        tenantId,
        propostaId,
        imovelId: imovel?.id ?? null,
        empreendimentoId: imovel ? null : empreendimentoId,
        proprietarioId: imovel?.proprietarioId ?? null,
        corretorId: requester.id,
        corretorNome: requester.name?.trim() || "Corretor",
      },
    });
  }

  private registrarStatus(
    tenantId: string,
    propostaId: string,
    status: PropostaStatus,
    requester: AuthenticatedUser,
  ) {
    return this.historico.append({
      tenantId,
      propostaId,
      tipo: "status",
      payload: { status },
      atorTipo: "corretor",
      atorId: requester.id,
      atorNome: requester.name ?? null,
    });
  }

  async nextCodigoPublic(tenantId: string) {
    return this.nextCodigo(tenantId);
  }

  async assertModuloPropostasPublic(requester: AuthenticatedUser) {
    return this.assertModuloPropostas(requester);
  }

  async remove(id: string, requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "propostas", "delete")) {
      throw new ForbiddenException("Você não tem permissão para excluir propostas.");
    }
    const tenantId = requireTenantId(requester);
    const existing = await this.prisma.proposta.findFirst({
      where: { id, tenantId },
      select: { id: true, autorId: true, corretorId: true, leadId: true },
    });
    if (!existing) throw new NotFoundException("Proposta não encontrada.");
    await this.ensureAccessible(existing, requester);

    await this.prisma.proposta.delete({ where: { id } });
    return { ok: true };
  }

  private async nextCodigo(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `PROP-${year}-`;
    const last = await this.prisma.proposta.findFirst({
      where: { tenantId, codigo: { startsWith: prefix } },
      orderBy: { codigo: "desc" },
      select: { codigo: true },
    });
    const seq = last ? Number(last.codigo.slice(prefix.length)) + 1 : 1;
    return `${prefix}${String(Number.isFinite(seq) ? seq : 1).padStart(4, "0")}`;
  }

  private isPropostaIndividual(role: Role) {
    return (
      role === Role.corretor ||
      role === Role.treinee ||
      role === Role.analista
    );
  }

  private async assertModuloPropostas(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { plano: true, modules: true },
    });
    if (!tenant) throw new NotFoundException("Imobiliária não encontrada.");
    const modules = applyPlanoModules(tenant.plano, tenant.modules);
    if (modules.propostas !== true) {
      throw new ForbiddenException(
        "O plano desta imobiliária não inclui o módulo de propostas.",
      );
    }
  }

  private async idsDaEquipe(requester: AuthenticatedUser) {
    const ids = await this.allowedCorretorIds(requester);
    return Array.from(new Set([...ids, requester.id]));
  }

  private async allowedCorretorIds(requester: AuthenticatedUser) {
    const ids = await this.teamScope.getVisibleCorretorIds(requester);
    return ids ?? [];
  }

  private async ensureAccessible(
    item: { autorId: string; corretorId: string | null; leadId: string | null },
    requester: AuthenticatedUser,
  ) {
    await this.assertModuloPropostas(requester);
    if (
      requester.role === Role.admin ||
      requester.role === Role.super_admin
    ) {
      return;
    }
    if (this.isPropostaIndividual(requester.role)) {
      if (item.autorId === requester.id || item.corretorId === requester.id) {
        return;
      }
      throw new NotFoundException("Proposta não encontrada.");
    }
    if (requester.role !== Role.gerente) {
      throw new ForbiddenException(
        "Apenas administradores, gerentes e corretores podem acessar propostas.",
      );
    }
    if (item.autorId === requester.id || item.corretorId === requester.id) {
      return;
    }
    const autorNaEquipe = await this.teamScope.canAccessCorretor(
      requester,
      item.autorId,
    );
    if (autorNaEquipe) return;
    if (item.corretorId) {
      const corretorNaEquipe = await this.teamScope.canAccessCorretor(
        requester,
        item.corretorId,
      );
      if (corretorNaEquipe) return;
    }
    throw new NotFoundException("Proposta não encontrada.");
  }

  private async ensureLeadAccessible(
    leadId: string,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, tenantId, perdidoAt: null },
      select: {
        id: true,
        nome: true,
        telefone: true,
        corretorId: true,
        construtoraId: true,
        empreendimentoId: true,
      },
    });
    if (!lead) throw new NotFoundException("Lead/cliente não encontrado.");
    const allowed = await this.teamScope.canAccessCorretor(
      requester,
      lead.corretorId,
    );
    if (!allowed) throw new NotFoundException("Lead/cliente não encontrado.");
    return lead;
  }
}
