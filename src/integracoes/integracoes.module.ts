import { Module } from '@nestjs/common';
import { FunisModule } from '../funis/funis.module';
import { LeadMonitoramentoModule } from '../leads/lead-monitoramento.module';
import { Discador3cController } from './discador-3c.controller';
import { Discador3cPoll } from './discador-3c.poll';
import { Discador3cService } from './discador-3c.service';
import { IntegracoesController } from './integracoes.controller';
import { IntegracoesService } from './integracoes.service';

@Module({
  imports: [FunisModule, LeadMonitoramentoModule],
  controllers: [IntegracoesController, Discador3cController],
  providers: [IntegracoesService, Discador3cService, Discador3cPoll],
  exports: [IntegracoesService, Discador3cService],
})
export class IntegracoesModule {}
