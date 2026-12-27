import { Body, Controller, Get, Param, Post, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { MergeTagihanDocumentsSchema, type MergeTagihanDocumentsInput } from '@bulog-wms/schema';
import { ZodValidationPipe } from '@/core/pipes/zod-validation.pipe';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import { WarehouseGuard } from '@/core/warehouse-context/warehouse.guard';
import { AuditLogAction } from '@/modules/audit-log/audit-log.decorator';
import { AuditLogInterceptor } from '@/modules/audit-log/audit-log.interceptor';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { CheckPolicies } from '@/modules/casl/policies.decorator';
import { PoliciesGuard } from '@/modules/casl/policies.guard';
import { TagihanMergeService } from '@/modules/tagihan/tagihan-merge.service';

@Controller('tagihan/:uuid/merge')
@UseGuards(JwtAuthGuard, WarehouseGuard, PoliciesGuard)
@UseInterceptors(AuditLogInterceptor)
export class TagihanMergeController {
  constructor(
    private readonly service: TagihanMergeService,
    private readonly warehouseContext: WarehouseContextService,
  ) {}

  @Get()
  @CheckPolicies((ability) => ability.can('read', 'Tagihan'))
  async getState(@Param('uuid') uuid: string) {
    return this.service.getState(this.warehouseContext.getWarehouseId()!, uuid);
  }

  @Post()
  @CheckPolicies((ability) => ability.can('update', 'Tagihan'))
  @AuditLogAction('TAGIHAN_DOCUMENTS_MERGE')
  async merge(
    @Req() req: any,
    @Param('uuid') uuid: string,
    @Body(new ZodValidationPipe(MergeTagihanDocumentsSchema)) body: MergeTagihanDocumentsInput,
  ) {
    return this.service.merge(this.warehouseContext.getWarehouseId()!, uuid, body, req.user.id);
  }
}
