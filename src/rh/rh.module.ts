import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { RhController } from './rh.controller';
import { RhMetaIntakeService } from './rh-meta-intake.service';
import { RhService } from './rh.service';

@Module({
  imports: [UsersModule],
  controllers: [RhController],
  providers: [RhService, RhMetaIntakeService],
  exports: [RhMetaIntakeService],
})
export class RhModule {}
