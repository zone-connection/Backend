import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { isCorretorLike } from '../common/utils/roles';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  decryptSecret,
  encryptSecret,
  metaTokenKey,
} from '../meta/meta-token.crypto';
import { formatarTelefone } from './integracoes.service';
import { findLeadsByPhoneDigits } from '../common/utils/lead-phone-lookup';

const PAGINAS_POR_RODADA = 5;

type Chamada3c = {
  id?: string;
  call_date?: string;
  number?: string;
  agent?: string;
  qualification?: string;
  qualification_note?: string;
  readable_status_text?: string;
  readable_amd_status_text?: string;
  speaking_time?: string;
  speaking_with_agent_time?: string;
  transcription?: string;
  recording?: string;
  recorded?: boolean;
};

type ListaChamadas = {
  data?: Chamada3c[];
  meta?: { pagination?: { total_pages?: number; current_page?: number } };
};

@Injectable()
export class Discador3cService {
  private readonly logger = new Logger(Discador3cService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async salvar(
    requester: AuthenticatedUser,
    body: { tenantSlug?: string; dominio?: string; token?: string; campanhaId?: string },
  ) {
    const tenantId = await this.tenantDe(requester, body.tenantSlug);
    const dominio = (body.dominio ?? '').trim().toLowerCase().replace(/\.3c\.plus$/, '');
    const campanhaId = (body.campanhaId ?? '').trim();
    const token = (body.token ?? '').trim();
    if (!dominio || !campanhaId || !token.startsWith('3cs_')) {
      throw new BadRequestException('Informe o domínio, a campanha e o token de serviço.');
    }
    const salva = await this.prisma.tenantDiscadorConexao.upsert({
      where: { tenantId },
      create: {
        tenantId,
        dominio,
        campanhaId,
        token: this.cifrar(token),
        pagina: 1,
        ativo: true,
      },
      update: {
        dominio,
        campanhaId,
        token: this.cifrar(token),
        ativo: true,
        pagina: 1,
      },
    });
    try {
      await this.sincronizarUma(salva.id);
    } catch (error) {
      this.logger.warn(
        `Primeira leitura do discador falhou: ${error instanceof Error ? error.message : 'erro'}`,
      );
    }
    return { tenantId, dominio, campanhaId, ativo: true };
  }

  async sincronizarTodas() {
    const conexoes = await this.prisma.tenantDiscadorConexao.findMany({
      where: { ativo: true },
    });
    for (const conexao of conexoes) {
      try {
        await this.sincronizarUma(conexao.id);
      } catch (error) {
        this.logger.warn(
          `Discador ${conexao.dominio} falhou: ${error instanceof Error ? error.message : 'erro'}`,
        );
      }
    }
  }

  async status(requester: AuthenticatedUser) {
    const tenantId = this.tenantDoUsuario(requester);
    const conexao = await this.prisma.tenantDiscadorConexao.findUnique({
      where: { tenantId },
      select: { ativo: true },
    });
    return { ativo: conexao?.ativo === true };
  }

  async listarDoLead(requester: AuthenticatedUser, leadId: string) {
    const tenantId = this.tenantDoUsuario(requester);
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, tenantId },
      select: { id: true, corretorId: true },
    });
    if (!lead) throw new NotFoundException('Lead não encontrado.');
    if (isCorretorLike(requester.role) && lead.corretorId !== requester.id) {
      throw new NotFoundException('Lead não encontrado.');
    }
    const chamadas = await this.prisma.integracaoChamada.findMany({
      where: { tenantId, leadId },
      orderBy: { inicioEm: 'desc' },
      take: 30,
      select: {
        id: true,
        inicioEm: true,
        fimEm: true,
        resumo: true,
        transcricao: true,
        resultado: true,
        audioUrl: true,
      },
    });
    return chamadas.map((item) => ({
      ...item,
      temAudio: Boolean(item.audioUrl),
      audioUrl: item.audioUrl ? `/api/leads/${leadId}/chamadas/${item.id}/audio` : '',
    }));
  }

  async audio(requester: AuthenticatedUser, leadId: string, chamadaId: string) {
    const tenantId = this.tenantDoUsuario(requester);
    const chamada = await this.prisma.integracaoChamada.findFirst({
      where: { id: chamadaId, tenantId, leadId },
    });
    if (!chamada?.audioUrl) throw new NotFoundException('Gravação não encontrada.');
    const conexao = await this.prisma.tenantDiscadorConexao.findUnique({
      where: { tenantId },
    });
    if (!conexao) throw new NotFoundException('Gravação não encontrada.');
    const resposta = await fetch(chamada.audioUrl, {
      headers: {
        Authorization: `Bearer ${this.abrir(conexao.token)}`,
        Accept: 'audio/mpeg',
      },
    });
    if (!resposta.ok) throw new NotFoundException('A 3C não entregou a gravação.');
    const tipo = resposta.headers.get('content-type') || 'audio/mpeg';
    const buffer = Buffer.from(await resposta.arrayBuffer());
    return new StreamableFile(buffer, {
      type: tipo,
      disposition: 'inline; filename="ligacao.mp3"',
    });
  }

  private async sincronizarUma(id: string) {
    const conexao = await this.prisma.tenantDiscadorConexao.findUnique({ where: { id } });
    if (!conexao?.ativo) return;
    const token = this.abrir(conexao.token);
    const { inicio, fim } = janela();
    let pagina = Math.max(1, conexao.pagina);
    let ultima = pagina;
    for (let i = 0; i < PAGINAS_POR_RODADA; i += 1) {
      const lista = await this.buscar(conexao.dominio, token, conexao.campanhaId, inicio, fim, pagina);
      const linhas = lista.data ?? [];
      for (const linha of linhas) {
        await this.gravar(conexao.tenantId, linha);
      }
      ultima = lista.meta?.pagination?.total_pages ?? pagina;
      if (pagina >= ultima) {
        pagina = 1;
        break;
      }
      pagina += 1;
    }
    await this.prisma.tenantDiscadorConexao.update({
      where: { id },
      data: { pagina, sincronizadoEm: new Date() },
    });
  }

  private async buscar(
    dominio: string,
    token: string,
    campanhaId: string,
    inicio: string,
    fim: string,
    page: number,
  ): Promise<ListaChamadas> {
    const query = new URLSearchParams({
      start_date: inicio,
      end_date: fim,
      campaign_id: campanhaId,
      per_page: '100',
      page: String(page),
    });
    const resposta = await fetch(
      `https://${dominio}.3c.plus/api/v1/calls?${query.toString()}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
    );
    if (!resposta.ok) {
      throw new Error(`3C respondeu ${resposta.status}`);
    }
    return (await resposta.json()) as ListaChamadas;
  }

  private async gravar(tenantId: string, linha: Chamada3c) {
    const externalId = linha.id?.trim();
    if (!externalId) return;
    const telefone = formatarTelefone(linha.number ?? '') ?? '';
    const lead = telefone
      ? (
          await findLeadsByPhoneDigits<{ id: string; telefone: string }>(
            this.prisma,
            {
              tenantId,
              phone: telefone,
              where: { perdidoAt: null },
              select: { id: true, telefone: true },
            },
          )
        )[0] ?? null
      : null;
    const transcricao = texto(linha.transcription);
    const resultado = texto(linha.qualification);
    const audioUrl = linha.recording?.startsWith('http') ? linha.recording : '';
    const resumo = [
      texto(linha.readable_status_text),
      texto(linha.readable_amd_status_text),
      texto(linha.agent) ? `Agente ${texto(linha.agent)}` : '',
      texto(linha.speaking_time) && linha.speaking_time !== '00:00:00'
        ? `Fala ${linha.speaking_time}`
        : '',
      texto(linha.qualification_note),
    ]
      .filter(Boolean)
      .join('. ');
    const atual = await this.prisma.integracaoChamada.findUnique({
      where: { tenantId_externalId: { tenantId, externalId } },
    });
    const data = {
      tenantId,
      externalId,
      leadId: lead?.id ?? atual?.leadId ?? null,
      telefone: telefone || atual?.telefone || '',
      inicioEm: parseData3c(linha.call_date),
      resumo: resumo || atual?.resumo || '',
      transcricao: transcricao || atual?.transcricao || '',
      resultado: resultado || atual?.resultado || '',
      audioUrl: audioUrl || atual?.audioUrl || '',
    };
    await this.prisma.integracaoChamada.upsert({
      where: { tenantId_externalId: { tenantId, externalId } },
      create: { id: crypto.randomUUID(), ...data },
      update: data,
    });
  }

  private async tenantDe(requester: AuthenticatedUser, slug?: string) {
    if (requester.role === Role.super_admin) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { slug: (slug ?? '').trim() },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Imobiliária não encontrada.');
      return tenant.id;
    }
    if (requester.role !== Role.admin || !requester.tenantId) {
      throw new BadRequestException('Só o administrador da imobiliária configura o discador.');
    }
    return requester.tenantId;
  }

  private tenantDoUsuario(requester: AuthenticatedUser) {
    if (!requester.tenantId) throw new BadRequestException('Usuário sem imobiliária.');
    return requester.tenantId;
  }

  private cifrar(token: string) {
    try {
      return encryptSecret(token, metaTokenKey(this.config));
    } catch {
      return token;
    }
  }

  private abrir(token: string) {
    if (token.startsWith('3cs_')) return token;
    return decryptSecret(token, metaTokenKey(this.config));
  }
}

function texto(valor?: string | null) {
  const limpo = valor?.trim() ?? '';
  return limpo === '-' ? '' : limpo;
}

function janela() {
  const fim = new Date();
  const inicio = new Date(fim.getTime() - 2 * 24 * 60 * 60 * 1000);
  const formato = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const render = (data: Date) => formato.format(data).replace('T', ' ');
  return { inicio: render(inicio), fim: render(fim) };
}

function parseData3c(valor?: string) {
  if (!valor) return null;
  const data = new Date(valor.replace(' ', 'T') + '-03:00');
  return Number.isNaN(data.getTime()) ? null : data;
}
