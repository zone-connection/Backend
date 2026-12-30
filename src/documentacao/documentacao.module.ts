import { Module, forwardRef } from '@nestjs/common';
import { EquipesModule } from '../equipes/equipes.module';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { DocumentacaoController } from './documentacao.controller';
import { DocumentacaoService } from './documentacao.service';

@Module({
  imports: [EquipesModule, forwardRef(() => FinanceiroModule)],
  controllers: [DocumentacaoController],
  providers: [DocumentacaoService],
  exports: [DocumentacaoService],
})
export class DocumentacaoModule {}
