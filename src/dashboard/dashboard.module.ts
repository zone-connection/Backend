import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { EquipesModule } from '../equipes/equipes.module';
import { FunisModule } from '../funis/funis.module';
import { MetasModule } from '../metas/metas.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { PlatformDashboardService } from './platform-dashboard.service';

@Module({
  imports: [AgendaModule, EquipesModule, FunisModule, MetasModule],
  controllers: [DashboardController],
  providers: [DashboardService, PlatformDashboardService],
})
export class DashboardModule {}
