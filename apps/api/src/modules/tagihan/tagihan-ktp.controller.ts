import { Controller, Get, Param, Post, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import { WarehouseGuard } from '@/core/warehouse-context/warehouse.guard';
import { AuditLogAction } from '@/modules/audit-log/audit-log.decorator';
import { AuditLogInterceptor } from '@/modules/audit-log/audit-log.interceptor';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { CheckPolicies } from '@/modules/casl/policies.decorator';
import { PoliciesGuard } from '@/modules/casl/policies.guard';
import { TagihanKtpService } from '@/modules/tagihan/tagihan-ktp.service';

@Controller('tagihan/:uuid/ktp')
@UseGuards(JwtAuthGuard, WarehouseGuard, PoliciesGuard)
@UseInterceptors(AuditLogInterceptor)
export class TagihanKtpController {
  constructor(
    private readonly service: TagihanKtpService,
    private readonly warehouseContext: WarehouseContextService,
  ) {}

  @Get()
  @CheckPolicies((ability) => ability.can('read', 'Tagihan'))
  async getState(@Param('uuid') uuid: string) {
    return this.service.getState(this.warehouseContext.getWarehouseId()!, uuid);
  }

  @Post()
  @CheckPolicies((ability) => ability.can('update', 'Tagihan'))
  @AuditLogAction('TAGIHAN_KTP_GENERATE')
  async generate(
    @Req() req: any,
    @Param('uuid') uuid: string,
  ) {
    return this.service.generate(this.warehouseContext.getWarehouseId()!, uuid, req.user.id);
  }
}
