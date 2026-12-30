import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { Discador3cService } from './discador-3c.service';

class SalvarDiscadorDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  tenantSlug?: string;

  @IsString()
  @MaxLength(80)
  dominio!: string;

  @IsString()
  @MaxLength(80)
  campanhaId!: string;

  @IsString()
  @MaxLength(200)
  token!: string;
}

@Controller()
export class Discador3cController {
  constructor(private readonly discador: Discador3cService) {}

  @Get('discador-3c/conexao')
  status(@CurrentUser() user: AuthenticatedUser) {
    return this.discador.status(user);
  }

  @Post('discador-3c/conexao')
  salvar(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SalvarDiscadorDto,
  ) {
    return this.discador.salvar(user, body);
  }

  @Get('leads/:id/chamadas')
  listar(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.discador.listarDoLead(user, id);
  }

  @Get('leads/:id/chamadas/:chamadaId/audio')
  audio(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('chamadaId', ParseUUIDPipe) chamadaId: string,
  ) {
    return this.discador.audio(user, id, chamadaId);
  }
}
