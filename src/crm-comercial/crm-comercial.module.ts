import { Module } from '@nestjs/common';
import { CrmComercialActivityService } from './crm-comercial-activity.service';
import { CrmComercialCatalogService } from './crm-comercial-catalog.service';
import { CrmComercialDashboardService } from './crm-comercial-dashboard.service';
import { CrmComercialController } from './crm-comercial.controller';
import { CrmComercialService } from './crm-comercial.service';

@Module({
  controllers: [CrmComercialController],
  providers: [
    CrmComercialService,
    CrmComercialCatalogService,
    CrmComercialActivityService,
    CrmComercialDashboardService,
  ],
})
export class CrmComercialModule {}
