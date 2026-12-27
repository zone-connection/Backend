import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CrmComercialActivityService } from './crm-comercial-activity.service';
import { CrmComercialCatalogService } from './crm-comercial-catalog.service';
import { CrmComercialDashboardService } from './crm-comercial-dashboard.service';
import {
  CreateInteractionDto,
  CreateObjectionDto,
  GoalQueryDto,
  ListActivitiesQueryDto,
  ListCompaniesQueryDto,
  MoveOpportunityDto,
  PeriodQueryDto,
  UpsertActivityDto,
  ReorderStagesDto,
  UpsertCatalogDto,
  UpsertCompanyDto,
  UpsertContactDto,
  UpsertGoalDto,
} from './crm-comercial.dto';
import { CrmComercialService } from './crm-comercial.service';

@Controller('crm-comercial')
@UseGuards(RolesGuard)
@Roles(Role.super_admin)
export class CrmComercialController {
  constructor(
    private readonly comercial: CrmComercialService,
    private readonly catalog: CrmComercialCatalogService,
    private readonly activities: CrmComercialActivityService,
    private readonly dashboard: CrmComercialDashboardService,
  ) {}

  @Get('dashboard')
  getDashboard(@Query() query: PeriodQueryDto) {
    return this.dashboard.dashboard(query);
  }

  @Get('catalogos')
  catalogos() {
    return this.catalog.list();
  }

  @Get('responsaveis')
  responsaveis() {
    return this.comercial.responsaveis();
  }

  @Get('empresas/resumo')
  companiesSummary() {
    return this.comercial.resumo();
  }

  @Get('empresas')
  listCompanies(@Query() query: ListCompaniesQueryDto) {
    return this.comercial.listCompanies(query);
  }

  @Post('empresas')
  createCompany(@Body() dto: UpsertCompanyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.comercial.createCompany(dto, user);
  }

  @Get('empresas/:id')
  getCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.comercial.getCompany(id);
  }

  @Patch('empresas/:id')
  updateCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertCompanyDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.comercial.updateCompany(id, dto, user);
  }

  @Delete('empresas/:id')
  deleteCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.comercial.deleteCompany(id);
  }

  @Post('empresas/:id/contatos')
  createContact(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertContactDto) {
    return this.comercial.createContact(id, dto);
  }

  @Patch('contatos/:id')
  updateContact(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertContactDto) {
    return this.comercial.updateContact(id, dto);
  }

  @Delete('contatos/:id')
  deleteContact(@Param('id', ParseUUIDPipe) id: string) {
    return this.comercial.deleteContact(id);
  }

  @Post('empresas/:id/interacoes')
  createInteraction(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateInteractionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.comercial.createInteraction(id, dto, user);
  }

  @Post('empresas/:id/objecoes')
  createObjection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateObjectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.comercial.createObjection(id, dto, user);
  }

  @Get('funil')
  funnel() {
    return this.comercial.funnel();
  }

  @Patch('oportunidades/:id/etapa')
  move(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveOpportunityDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.comercial.moveOpportunity(id, dto, user);
  }

  @Get('atividades/resumo')
  activitiesSummary() {
    return this.activities.resumo();
  }

  @Get('atividades')
  listActivities(@Query() query: ListActivitiesQueryDto) {
    return this.activities.list(query);
  }

  @Post('atividades')
  createActivity(@Body() dto: UpsertActivityDto, @CurrentUser() user: AuthenticatedUser) {
    return this.activities.create(dto, user);
  }

  @Patch('atividades/:id')
  updateActivity(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertActivityDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.activities.update(id, dto, user);
  }

  @Post('atividades/:id/concluir')
  completeActivity(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.activities.complete(id, user);
  }

  @Post('atividades/:id/cancelar')
  cancelActivity(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.activities.cancel(id, user);
  }

  @Get('metas')
  getGoal(@Query() query: GoalQueryDto) {
    return this.dashboard.getGoal(query);
  }

  @Put('metas')
  saveGoal(@Body() dto: UpsertGoalDto) {
    return this.dashboard.saveGoal(dto);
  }

  @Post('catalogos/etapas')
  createStage(@Body() dto: UpsertCatalogDto) {
    return this.catalog.createStage(dto);
  }

  @Post('catalogos/etapas/padrao')
  restoreStages() {
    return this.catalog.restoreDefaultStages();
  }

  @Patch('catalogos/etapas/ordem')
  reorderStages(@Body() dto: ReorderStagesDto) {
    return this.catalog.reorderStages(dto.ids);
  }

  @Patch('catalogos/etapas/:id')
  updateStage(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCatalogDto) {
    return this.catalog.updateStage(id, dto);
  }

  @Post('catalogos/origens')
  createSource(@Body() dto: UpsertCatalogDto) {
    return this.catalog.createNamed('sources', dto);
  }

  @Patch('catalogos/origens/:id')
  updateSource(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCatalogDto) {
    return this.catalog.updateNamed('sources', id, dto);
  }

  @Post('catalogos/motivos-perda')
  createLoss(@Body() dto: UpsertCatalogDto) {
    return this.catalog.createNamed('lossReasons', dto);
  }

  @Patch('catalogos/motivos-perda/:id')
  updateLoss(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCatalogDto) {
    return this.catalog.updateNamed('lossReasons', id, dto);
  }

  @Post('catalogos/tipos-atividade')
  createActivityType(@Body() dto: UpsertCatalogDto) {
    return this.catalog.createNamed('activityTypes', dto);
  }

  @Patch('catalogos/tipos-atividade/:id')
  updateActivityType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCatalogDto) {
    return this.catalog.updateNamed('activityTypes', id, dto);
  }

  @Post('catalogos/tipos-objecao')
  createObjectionType(@Body() dto: UpsertCatalogDto) {
    return this.catalog.createNamed('objectionTypes', dto);
  }

  @Patch('catalogos/tipos-objecao/:id')
  updateObjectionType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCatalogDto) {
    return this.catalog.updateNamed('objectionTypes', id, dto);
  }
}
