import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { EmpreendimentosService } from './empreendimentos.service';

@Controller('publico/empreendimentos')
export class PublicoEmpreendimentosController {
  constructor(private readonly empreendimentos: EmpreendimentosService) {}

  @Public()
  @Get('catalogo/:tenantSlug/imoveis/:id')
  findPublicImovel(
    @Param('tenantSlug') tenantSlug: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.empreendimentos.findPublicImovel(tenantSlug, id);
  }

  @Public()
  @Get('catalogo/:tenantSlug')
  listPublicCatalog(@Param('tenantSlug') tenantSlug: string) {
    return this.empreendimentos.listPublicCatalog(tenantSlug);
  }

  @Public()
  @Get(':tenantSlug/:corretorSlug/:slug')
  findPublicByCorretor(
    @Param('tenantSlug') tenantSlug: string,
    @Param('corretorSlug') corretorSlug: string,
    @Param('slug') slug: string,
  ) {
    return this.empreendimentos.findPublicByCorretor(
      tenantSlug,
      corretorSlug,
      slug,
    );
  }

  @Public()
  @Get(':tenantSlug/:slug')
  findPublicBySlug(
    @Param('tenantSlug') tenantSlug: string,
    @Param('slug') slug: string,
  ) {
    return this.empreendimentos.findPublicBySlug(tenantSlug, slug);
  }

  @Public()
  @Get(':id')
  findPublic(@Param('id', ParseUUIDPipe) id: string) {
    return this.empreendimentos.findPublic(id);
  }
}
