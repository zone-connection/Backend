import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { Role } from "@prisma/client";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { RolesGuard } from "../common/guards/roles.guard";
import { AuthenticatedUser } from "../common/types/authenticated-user";
import {
  documentUploadInterceptor,
  imageUploadInterceptor,
} from "../media/media.constants";
import { CreateEmpreendimentoDto } from "./dto/create-empreendimento.dto";
import { ImportarImoveisDto } from "./dto/importar-imoveis.dto";
import { UpdateEmpreendimentoDto } from "./dto/update-empreendimento.dto";
import { QueryEmpreendimentosDto } from "./dto/query-empreendimentos.dto";
import { EmpreendimentosService } from "./empreendimentos.service";

const IMAGE_ROLES = [Role.admin, Role.gerente, Role.analista, Role.treinee] as const;

@Controller("empreendimentos")
@UseGuards(RolesGuard)
export class EmpreendimentosController {
  constructor(
    private readonly empreendimentosService: EmpreendimentosService,
  ) {}

  @Get()
  @Roles(
    Role.admin,
    Role.gerente,
    Role.corretor,
    Role.analista,
    Role.treinee,
    Role.financeiro,
    Role.super_admin,
  )
  list(
    @Query() query: QueryEmpreendimentosDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.list(query, requester);
  }

  @Get("categorias-site")
  @Roles(Role.admin, Role.gerente, Role.corretor, Role.analista, Role.treinee)
  listCategorias(@CurrentUser() requester: AuthenticatedUser) {
    return this.empreendimentosService.listCategorias(requester);
  }

  @Post("categorias-site")
  @Roles(...IMAGE_ROLES)
  createCategoria(
    @Body() body: { nome: string; descricao?: string; icone?: string },
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.createCategoria(body, requester);
  }

  @Patch("categorias-site/:id")
  @Roles(...IMAGE_ROLES)
  updateCategoria(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: { nome?: string; descricao?: string; icone?: string; ativo?: boolean },
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.updateCategoria(id, body, requester);
  }

  @Delete("categorias-site/:id")
  @Roles(...IMAGE_ROLES)
  removeCategoria(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.removeCategoria(id, requester);
  }

  @Post("categorias-site/:id/capa")
  @Roles(...IMAGE_ROLES)
  @UseInterceptors(imageUploadInterceptor())
  uploadCapaCategoria(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.uploadCapaCategoria(id, file, requester);
  }

  @Get(":id/matches")
  @Roles(Role.admin, Role.gerente, Role.corretor, Role.analista, Role.treinee)
  listMatches(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.listMatches(id, requester);
  }

  @Get(":id")
  @Roles(Role.admin, Role.gerente, Role.corretor, Role.analista, Role.treinee)
  findOne(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.findOne(id, requester);
  }

  @Post("importar")
  @Roles(...IMAGE_ROLES)
  importar(
    @Body() dto: ImportarImoveisDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.importar(dto, requester);
  }

  @Post()
  @Roles(...IMAGE_ROLES)
  create(
    @Body() dto: CreateEmpreendimentoDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.create(dto, requester);
  }

  @Post(":id/imagens")
  @Roles(...IMAGE_ROLES)
  @UseInterceptors(imageUploadInterceptor())
  uploadImagem(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.uploadImagem(id, file, requester);
  }

  @Post(":id/book")
  @Roles(...IMAGE_ROLES)
  @UseInterceptors(documentUploadInterceptor())
  uploadBook(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.uploadBook(id, file, requester);
  }

  @Post(":id/planta")
  @Roles(...IMAGE_ROLES)
  @UseInterceptors(imageUploadInterceptor())
  uploadPlanta(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.uploadPlanta(id, file, requester);
  }

  @Patch(":id")
  @Roles(...IMAGE_ROLES, Role.corretor)
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmpreendimentoDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.update(id, dto, requester);
  }

  @Delete(":id/imagens/:index")
  @Roles(...IMAGE_ROLES)
  removeImagem(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("index", ParseIntPipe) index: number,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.removeImagem(id, index, requester);
  }

  @Delete(":id")
  @Roles(Role.admin, Role.analista, Role.treinee)
  remove(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.empreendimentosService.remove(id, requester);
  }
}
