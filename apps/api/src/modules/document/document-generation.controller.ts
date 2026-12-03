import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
  Req,
  Res,
  HttpCode,
} from '@nestjs/common';
import type { Response } from 'express';
import { DocumentGenerationService } from './document-generation.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { WarehouseGuard } from '../../core/warehouse-context/warehouse.guard';
import { PoliciesGuard } from '../casl/policies.guard';
import { CheckPolicies } from '../casl/policies.decorator';
import { AuditLogInterceptor } from '../audit-log/audit-log.interceptor';
import { AuditLogAction } from '../audit-log/audit-log.decorator';
import {
  GenerateDocumentSchema,
  PreviewDocumentSchema,
} from '@bulog-wms/schema';
import type {
  GenerateDocumentInput,
  PreviewDocumentInput,
} from '@bulog-wms/schema';
import { ZodValidationPipe } from '../../core/pipes/zod-validation.pipe';

@Controller('document')
@UseGuards(JwtAuthGuard, WarehouseGuard, PoliciesGuard)
@UseInterceptors(AuditLogInterceptor)
export class DocumentGenerationController {
  constructor(private readonly service: DocumentGenerationService) {}

  @Post('generate')
  @CheckPolicies((ability) => ability.can('create', 'DocumentGenerated'))
  @AuditLogAction('DOCUMENT_GENERATE')
  async generate(
    @Req() req: any,
    @Body(new ZodValidationPipe(GenerateDocumentSchema))
    body: GenerateDocumentInput,
  ) {
    const userId = req.user.id;
    return this.service.generate(body, userId);
  }

  /** Live preview PDF of the form being filled; not stored or audited */
  @Post('preview')
  @HttpCode(200)
  @CheckPolicies((ability) => ability.can('create', 'DocumentGenerated'))
  async preview(
    @Body(new ZodValidationPipe(PreviewDocumentSchema))
    body: PreviewDocumentInput,
    @Res() res: Response,
  ) {
    const pdf = await this.service.preview(body);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': pdf.length,
      'Cache-Control': 'no-store',
    });
    res.end(pdf);
  }

  /** Suggested SDI number: last generated in this warehouse + 1 */
  @Get('next-number')
  @CheckPolicies((ability) => ability.can('create', 'DocumentGenerated'))
  async nextNumber() {
    return this.service.nextDocumentNumber();
  }

  @Get('generated')
  @CheckPolicies((ability) => ability.can('read', 'DocumentGenerated'))
  async findAll(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('templateId') templateId?: string,
    @Query('categoryId') categoryId?: string,
    @Query('status') status?: string,
    @Query('generatedBy') generatedBy?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const parsedPage = page ? parseInt(page, 10) : undefined;
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;

    return this.service.findAll({
      page: parsedPage,
      limit: parsedLimit,
      search,
      templateId,
      categoryId,
      status,
      generatedBy,
      startDate,
      endDate,
    });
  }

  @Get('generated/:uuid')
  @CheckPolicies((ability) => ability.can('read', 'DocumentGenerated'))
  async findOne(@Param('uuid') uuid: string) {
    return this.service.findOne(uuid);
  }

  @Get('generated/:uuid/preview')
  @CheckPolicies((ability) => ability.can('read', 'DocumentGenerated'))
  async getPreviewUrl(@Param('uuid') uuid: string) {
    const url = await this.service.getPreviewUrl(uuid);
    return { url };
  }

  @Get('generated/:uuid/download/docx')
  @CheckPolicies((ability) => ability.can('read', 'DocumentGenerated'))
  @AuditLogAction('DOCUMENT_DOWNLOAD')
  async getDownloadDocxUrl(@Param('uuid') uuid: string) {
    const url = await this.service.getDownloadDocxUrl(uuid);
    return { url };
  }

  @Get('generated/:uuid/download/pdf')
  @CheckPolicies((ability) => ability.can('read', 'DocumentGenerated'))
  @AuditLogAction('DOCUMENT_DOWNLOAD')
  async getDownloadPdfUrl(@Param('uuid') uuid: string) {
    const url = await this.service.getDownloadPdfUrl(uuid);
    return { url };
  }

  @Delete('generated/:uuid')
  @CheckPolicies((ability) => ability.can('delete', 'DocumentGenerated'))
  @AuditLogAction('DOCUMENT_DELETE')
  async remove(@Param('uuid') uuid: string) {
    return this.service.remove(uuid);
  }
}
