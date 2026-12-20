import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { imageUploadInterceptor, documentUploadInterceptor } from '../media/media.constants';
import { UpdateTenantCompanyDto } from './dto/update-tenant-company.dto';
import { UpdatePropostaValoresOrdemDto } from './dto/update-proposta-valores-ordem.dto';
import { TenantsService } from './tenants.service';

/**
 * Cadastro da imobiliária do tenant logado.
 * Leitura: admin/gerente (contratos). Escrita: só admin.
 */
@Controller('tenant/company')
@UseGuards(RolesGuard)
export class TenantCompanyController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get()
  @Roles(
    Role.admin,
    Role.gerente,
    Role.corretor,
    Role.treinee,
    Role.analista,
  )
  getCompany(@CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.getCompanyProfile(requester);
  }

  @Get('proposta-valores-ordem')
  @Roles(
    Role.admin,
    Role.gerente,
    Role.corretor,
    Role.treinee,
    Role.analista,
  )
  getPropostaValoresOrdem(@CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.getPropostaValoresOrdem(requester);
  }

  @Patch('proposta-valores-ordem')
  @Roles(Role.admin)
  updatePropostaValoresOrdem(
    @CurrentUser() requester: AuthenticatedUser,
    @Body() dto: UpdatePropostaValoresOrdemDto,
  ) {
    return this.tenantsService.updatePropostaValoresOrdem(requester, dto.ordem);
  }

  @Patch()
  @Roles(Role.admin)
  updateCompany(
    @CurrentUser() requester: AuthenticatedUser,
    @Body() dto: UpdateTenantCompanyDto,
  ) {
    return this.tenantsService.updateCompanyProfile(requester, dto);
  }

  @Post('logo')
  @Roles(Role.admin)
  @UseInterceptors(imageUploadInterceptor())
  uploadLogo(
    @CurrentUser() requester: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.tenantsService.uploadCompanyLogo(requester, file);
  }

  @Delete('logo')
  @Roles(Role.admin)
  removeLogo(@CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.removeCompanyLogo(requester);
  }

  @Post('intermediacao-modelo')
  @Roles(Role.admin)
  @UseInterceptors(documentUploadInterceptor())
  uploadIntermediacaoModelo(
    @CurrentUser() requester: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.tenantsService.uploadIntermediacaoModelo(requester, file);
  }

  @Delete('intermediacao-modelo')
  @Roles(Role.admin)
  removeIntermediacaoModelo(@CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.removeIntermediacaoModelo(requester);
  }
}
