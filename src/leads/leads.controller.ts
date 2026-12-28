import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { LeadsService } from './leads.service';
import { LeadConversaoService } from './lead-conversao.service';
import { ConverterLeadClienteDto } from './dto/converter-lead-cliente.dto';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { UpdateLeadStageDto } from './dto/update-lead-stage.dto';
import { QueryLeadsDto } from './dto/query-leads.dto';
import { MarkLeadLostDto } from './dto/mark-lead-lost.dto';
import {
  MarkLeadsLostBulkDto,
  RemoveLeadsBulkDto,
} from './dto/mark-leads-lost-bulk.dto';
import { CheckImportLeadsDto, ImportLeadsDto } from './dto/import-leads.dto';
import { AdiarPrazoDto } from './dto/adiar-prazo.dto';
import { SendLeadWhatsappDto } from './dto/send-lead-whatsapp.dto';
import {
  CreateLeadInteresseDto,
  UpdateLeadInteresseDto,
} from './dto/lead-interesse.dto';
import {
  DistribuirCorretoresDto,
  DistribuirEquipesDto,
} from './dto/distribuir-leads.dto';

class RestaurarLeadDto {
  @IsUUID()
  corretorId!: string;
}

/**
 * Leads / clientes. Acessível a qualquer usuário autenticado; a visibilidade é
 * filtrada por perfil no service (corretor vê só os próprios; gerente/admin, todos).
 */
@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leadsService: LeadsService,
    private readonly leadConversao: LeadConversaoService,
  ) {}

  @Post()
  create(
    @Body() dto: CreateLeadDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.create(dto, requester);
  }

  @Post('import')
  importMany(
    @Body() dto: ImportLeadsDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.importMany(dto, requester);
  }

  @Post('import/check')
  checkImport(
    @Body() dto: CheckImportLeadsDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.checkImportDuplicates(dto, requester);
  }

  @Get('distribuir/resumo')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  distribuirResumo(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.distribuirResumo(requester);
  }

  /** Recebidos (createdAt) e distribuídos (atribuição a corretor) no intervalo. */
  @Get('indicadores-periodo')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  indicadoresPeriodo(
    @Query('inicio') inicio: string,
    @Query('fim') fim: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.indicadoresPeriodo(requester, inicio, fim);
  }

  @Post('distribuir/equipes')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  distribuirEquipes(
    @Body() dto: DistribuirEquipesDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.distribuirEquipes(dto, requester);
  }

  @Post('distribuir/corretores')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  distribuirCorretores(
    @Body() dto: DistribuirCorretoresDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.distribuirCorretores(dto, requester);
  }

  @Post('desvincular')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  desvincularCorretores(
    @Body() dto: RemoveLeadsBulkDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.desvincularCorretores(dto.ids, requester);
  }

  /** Soft-delete em lote — precisa ficar antes de POST :id/perder. */
  @Post('perder')
  markLostMany(
    @Body() dto: MarkLeadsLostBulkDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.markLostMany(dto.ids, dto.motivo, requester);
  }

  /** Exclusão definitiva em lote — admin, ou gerente com a preferência ligada. */
  @Post('perdidos/excluir')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.super_admin, Role.gerente)
  removeMany(
    @Body() dto: RemoveLeadsBulkDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.removeMany(dto.ids, requester);
  }

  @Get()
  findAll(
    @Query() query: QueryLeadsDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.findAll(query, requester);
  }

  /**
   * Corretores ativos para atribuição de lead / select.
   * Admin, gerente e analista: todos os corretores do tenant.
   * Corretor: só a si. Precisa ficar antes de GET :id.
   */
  @Get('assignees')
  listAssignees(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.listAssignees(requester);
  }

  @Get('perdidos-kpis')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.super_admin, Role.corretor, Role.gerente)
  lostKpis(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.findLostKpis(requester);
  }

  /** Leads perdidos — admin, solo, ou gerente com a preferência ligada. Antes de GET :id. */
  @Get('perdidos')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.super_admin, Role.corretor, Role.gerente)
  findLost(
    @Query() query: QueryLeadsDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.findLost(query, requester);
  }

  /** Clientes perdidos — corretor/treinee (própria carteira). Antes de GET :id. */
  @Get('clientes-perdidos')
  @UseGuards(RolesGuard)
  @Roles(Role.corretor, Role.treinee)
  findLostClientes(
    @Query() query: QueryLeadsDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.findLostClientes(query, requester);
  }

  @Get('monitoramento/corretores')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente, Role.analista, Role.super_admin)
  monitoramentoCorretores(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.listCorretoresMonitoramento(requester);
  }

  @Post('monitoramento/sync')
  @HttpCode(HttpStatus.OK)
  syncMonitoramento(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.syncMonitoramentoNotificacoes(requester);
  }

  @Get('caca-lead')
  listCacaLead(@CurrentUser() requester: AuthenticatedUser) {
    return this.leadsService.listCacaLead(requester);
  }

  @Post(':id/pegar')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente, Role.corretor, Role.treinee)
  pegarCacaLead(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.pegarCacaLead(id, requester);
  }

  @Get(':id/whatsapp-chat')
  getWhatsappChat(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.getWhatsappChat(id, requester);
  }

  @Post(':id/whatsapp-chat')
  sendWhatsappChat(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendLeadWhatsappDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.sendWhatsappChat(id, dto.content, requester);
  }

  @Get(':id/atribuicoes')
  historicoAtribuicao(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.historicoAtribuicao(id, requester);
  }

  @Get(':id/imoveis-compativeis')
  imoveisCompativeis(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.imoveisCompativeis(id, requester);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.findOne(id, requester);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.update(id, dto, requester);
  }

  @Patch(':id/stage')
  updateStage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadStageDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.updateStage(id, dto, requester);
  }

  @Post(':id/tornar-cliente')
  tornarCliente(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.tornarCliente(id, requester);
  }

  @Post(':id/converter-cliente')
  @UseGuards(RolesGuard)
  @Roles(Role.super_admin)
  converterCliente(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConverterLeadClienteDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadConversao.converter(id, dto, requester);
  }

  @Post(':id/interesses')
  addInteresse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateLeadInteresseDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.addInteresse(id, dto, requester);
  }

  @Patch(':id/interesses/:interesseId')
  updateInteresse(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('interesseId', ParseUUIDPipe) interesseId: string,
    @Body() dto: UpdateLeadInteresseDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.updateInteresse(id, interesseId, dto, requester);
  }

  @Delete(':id/interesses/:interesseId')
  removeInteresse(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('interesseId', ParseUUIDPipe) interesseId: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.removeInteresse(id, interesseId, requester);
  }

  /** Devolve um lead perdido ao funil, no corretor escolhido. */
  @Post(':id/restaurar')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  restaurar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RestaurarLeadDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.restaurar(id, dto.corretorId, requester);
  }

  /** Soft-delete operacional: lead vai para Leads Perdidos. */
  @Post(':id/perder')
  markLost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkLeadLostDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.markLost(id, dto.motivo, requester);
  }

  @Post(':id/prazo/adiar')
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.gerente)
  adiarPrazo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdiarPrazoDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.adiarPrazo(id, dto, requester);
  }

  @Get(':id/prazo/adiamentos')
  listPrazoAdiamentos(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leadsService.listPrazoAdiamentos(id, requester);
  }

  /** Exclusão definitiva — só admin. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(RolesGuard)
  @Roles(Role.admin, Role.super_admin, Role.gerente)
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    await this.leadsService.remove(id, requester);
  }
}
