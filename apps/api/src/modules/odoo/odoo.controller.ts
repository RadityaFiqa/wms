import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  UseInterceptors,
  Req,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { OdooRepository } from './odoo.repository';
import { OdooAuthService } from './odoo-auth.service';
import { OdooSessionManager } from './odoo-session.manager';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { WarehouseGuard } from '../../core/warehouse-context/warehouse.guard';
import { PoliciesGuard } from '../casl/policies.guard';
import { CheckPolicies } from '../casl/policies.decorator';
import { AuditLogInterceptor } from '../audit-log/audit-log.interceptor';
import { AuditLogAction } from '../audit-log/audit-log.decorator';
import {
  CreateOdooAccountSchema,
  UpdateOdooAccountSchema,
} from '@bulog-wms/schema';
import type {
  CreateOdooAccountInput,
  UpdateOdooAccountInput,
} from '@bulog-wms/schema';
import { ZodValidationPipe } from '../../core/pipes/zod-validation.pipe';
import { encrypt } from '../../core/utils/encryption.util';
import { WarehouseContextService } from '../../core/warehouse-context/warehouse-context.service';

import { OdooSyncProgressService } from './odoo-sync-progress.service';
import { OdooSyncService } from './odoo-sync.service';
import { OdooNonCommoditySyncService } from './odoo-non-commodity-sync.service';

@Controller('odoo-accounts')
@UseGuards(JwtAuthGuard, WarehouseGuard, PoliciesGuard)
@UseInterceptors(AuditLogInterceptor)
export class OdooController {
  constructor(
    private readonly repository: OdooRepository,
    private readonly authService: OdooAuthService,
    private readonly sessionManager: OdooSessionManager,
    private readonly warehouseContext: WarehouseContextService,
    private readonly odooSyncService: OdooSyncService,
    private readonly nonCommoditySyncService: OdooNonCommoditySyncService,
    private readonly syncProgress: OdooSyncProgressService,
  ) {}

  @Post()
  @CheckPolicies((ability) => ability.can('create', 'OdooAccount'))
  @AuditLogAction('ODOO_CONFIG_CREATE')
  async create(
    @Body(new ZodValidationPipe(CreateOdooAccountSchema))
    body: CreateOdooAccountInput,
    @Req() req: any,
  ) {
    this.assertWarehouseAccess(req, body.warehouseId);
    const isNonCommodity = Boolean(body.isNonCommodity);
    // Check if configuration of this type already exists for this warehouse
    const existing = await this.repository.findByWarehouseId(
      body.warehouseId,
      isNonCommodity,
    );
    if (existing) {
      throw new BadRequestException(
        `Konfigurasi Odoo ${isNonCommodity ? 'Non Commodity' : 'Commodity'} untuk gudang ini sudah ada.`,
      );
    }

    const encryptedPassword = encrypt(body.password);
    const account = await this.repository.create({
      warehouseId: body.warehouseId,
      baseUrl: body.baseUrl,
      username: body.username,
      encryptedPassword,
      isActive: true,
      isNonCommodity,
    });

    return this.sanitize(account);
  }

  @Get()
  @CheckPolicies((ability) => ability.can('read', 'OdooAccount'))
  async findOneForWarehouse() {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Warehouse context (header x-warehouse-id) diperlukan.',
      );
    }
    const accounts =
      await this.repository.findAccountsByWarehouseId(warehouseId);
    const commodity = accounts.find((a) => !a.isNonCommodity) || null;
    const nonCommodity = accounts.find((a) => a.isNonCommodity) || null;

    return {
      commodity: await this.withSyncProgress(commodity),
      nonCommodity: await this.withSyncProgress(nonCommodity),
      accounts: accounts.map((a) => this.sanitize(a)),
      ...(commodity ? this.sanitize(commodity) : {}),
    };
  }

  @Get(':uuid')
  @CheckPolicies((ability) => ability.can('read', 'OdooAccount'))
  async findOne(@Param('uuid') uuid: string, @Req() req: any) {
    const account = await this.findAccessibleAccount(uuid, req);
    return this.sanitize(account);
  }

  @Put(':uuid')
  @CheckPolicies((ability) => ability.can('update', 'OdooAccount'))
  @AuditLogAction('ODOO_CONFIG_UPDATE')
  async update(
    @Param('uuid') uuid: string,
    @Body(new ZodValidationPipe(UpdateOdooAccountSchema))
    body: UpdateOdooAccountInput,
    @Req() req: any,
  ) {
    this.assertWarehouseAccess(req, body.warehouseId);
    const existing = await this.findAccessibleAccount(uuid, req);

    const isNonCommodity =
      body.isNonCommodity !== undefined
        ? body.isNonCommodity
        : existing.isNonCommodity;

    // Check if warehouse is changing and already assigned to another odoo account config of same type
    if (
      existing.warehouseId !== body.warehouseId ||
      existing.isNonCommodity !== isNonCommodity
    ) {
      const warehouseAssignee = await this.repository.findByWarehouseId(
        body.warehouseId,
        isNonCommodity,
      );
      if (warehouseAssignee && warehouseAssignee.uuid !== uuid) {
        throw new BadRequestException(
          `Gudang tujuan sudah dikonfigurasi dengan akun Odoo ${isNonCommodity ? 'Non Commodity' : 'Commodity'}.`,
        );
      }
    }

    const updateData: any = {
      warehouseId: body.warehouseId,
      baseUrl: body.baseUrl,
      username: body.username,
      isActive: body.isActive,
      isNonCommodity,
    };

    if (body.password) {
      updateData.encryptedPassword = encrypt(body.password);
      // Invalidate existing session if credentials change
      updateData.sessionId = null;
      updateData.csrfToken = null;
      updateData.sessionExpiredAt = null;
    }

    const updated = await this.repository.update(uuid, updateData);
    return this.sanitize(updated);
  }

  @Delete(':uuid')
  @CheckPolicies((ability) => ability.can('delete', 'OdooAccount'))
  @AuditLogAction('ODOO_CONFIG_DELETE')
  async remove(@Param('uuid') uuid: string, @Req() req: any) {
    const existing = await this.findAccessibleAccount(uuid, req);
    await this.repository.delete(uuid);
    return { message: 'Konfigurasi Odoo berhasil dihapus.' };
  }

  @Post('test-connection-raw')
  @CheckPolicies((ability) => ability.can('create', 'OdooAccount'))
  async testConnectionRaw(@Body() body: any) {
    const { baseUrl, username, password } = body;
    if (!baseUrl || !username || !password) {
      throw new BadRequestException(
        'Base URL, username, dan password harus diisi.',
      );
    }
    return this.authService.testConnectionRaw(baseUrl, username, password);
  }

  @Post(':uuid/test-connection')
  @CheckPolicies((ability) => ability.can('update', 'OdooAccount'))
  @AuditLogAction('ODOO_CONNECTION_TEST')
  async testConnection(@Param('uuid') uuid: string, @Req() req: any) {
    await this.findAccessibleAccount(uuid, req);
    const ipAddress =
      req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const ipStr = Array.isArray(ipAddress)
      ? ipAddress[0]
      : ipAddress || undefined;

    return this.authService.testConnectionByUuid(
      uuid,
      req.user?.id,
      ipStr,
      userAgent,
    );
  }

  @Post(':uuid/deactivate')
  @CheckPolicies((ability) => ability.can('update', 'OdooAccount'))
  @AuditLogAction('ODOO_CONFIG_DEACTIVATE')
  async deactivate(@Param('uuid') uuid: string, @Req() req: any) {
    const existing = await this.findAccessibleAccount(uuid, req);
    // Invalidate session on deactivation
    const updated = await this.repository.update(uuid, {
      isActive: false,
      sessionId: null,
      csrfToken: null,
      sessionExpiredAt: null,
    });
    return this.sanitize(updated);
  }

  @Post(':uuid/activate')
  @CheckPolicies((ability) => ability.can('update', 'OdooAccount'))
  @AuditLogAction('ODOO_CONFIG_ACTIVATE')
  async activate(@Param('uuid') uuid: string, @Req() req: any) {
    const existing = await this.findAccessibleAccount(uuid, req);
    const updated = await this.repository.update(uuid, { isActive: true });
    return this.sanitize(updated);
  }

  @Post(':uuid/refresh')
  @CheckPolicies((ability) => ability.can('update', 'OdooAccount'))
  @AuditLogAction('ODOO_SESSION_MANUAL_REFRESH')
  async refreshSession(@Param('uuid') uuid: string, @Req() req: any) {
    const existing = await this.findAccessibleAccount(uuid, req);
    if (!existing.isActive) {
      throw new BadRequestException(
        'Akun Odoo tidak aktif. Aktifkan akun terlebih dahulu.',
      );
    }

    await this.sessionManager.invalidateSession(existing.id);
    await this.authService.establishSession(existing.id);

    const updated = await this.repository.findById(existing.id);
    return this.sanitize(updated);
  }

  @Post('sync')
  @CheckPolicies((ability) => ability.can('update', 'Inventory'))
  @AuditLogAction('ODOO_UNIFIED_SYNC')
  async sync(@Req() req: any) {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Warehouse context (header x-warehouse-id) diperlukan.',
      );
    }
    const triggeredBy = req.user?.email || 'System';
    return this.odooSyncService.triggerSyncAll(warehouseId, triggeredBy);
  }

  @Post('sync/non-commodity')
  @CheckPolicies((ability) => ability.can('update', 'DocumentPurchaseOrder'))
  @AuditLogAction('ODOO_NON_COMMODITY_SYNC')
  async syncNonCommodity(@Req() req: any) {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Warehouse context (header x-warehouse-id) diperlukan.',
      );
    }
    const triggeredBy = req.user?.email || 'System';
    return this.nonCommoditySyncService.triggerSync(warehouseId, triggeredBy);
  }

  @Post('sync/non-commodity/reset')
  @CheckPolicies((ability) => ability.can('update', 'DocumentPurchaseOrder'))
  @AuditLogAction('ODOO_NON_COMMODITY_RESET_OFFSET')
  async resetNonCommodityOffset() {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Warehouse context (header x-warehouse-id) diperlukan.',
      );
    }
    return this.nonCommoditySyncService.resetOffset(warehouseId);
  }

  @Post('sync/non-commodity/documents/:uuid')
  @CheckPolicies((ability) => ability.can('update', 'DocumentPurchaseOrder'))
  @AuditLogAction('ODOO_NON_COMMODITY_FORCE_SYNC')
  async forceSyncNonCommodityDocument(
    @Param('uuid') uuid: string,
    @Req() req: any,
  ) {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Warehouse context (header x-warehouse-id) diperlukan.',
      );
    }
    const triggeredBy = req.user?.email || 'System';
    return this.nonCommoditySyncService.forceSyncDocument(
      warehouseId,
      uuid,
      triggeredBy,
    );
  }

  /** Only a super admin may manage Odoo accounts outside the active warehouse */
  private assertWarehouseAccess(req: any, warehouseId: number) {
    if (
      req.user?.role?.name !== 'SUPER_ADMIN' &&
      this.warehouseContext.getWarehouseId() !== warehouseId
    ) {
      throw new ForbiddenException(
        'Anda hanya dapat mengelola akun Odoo untuk gudang aktif Anda.',
      );
    }
  }

  private async findAccessibleAccount(uuid: string, req: any) {
    const account = await this.repository.findByUuid(uuid);
    if (!account) {
      throw new BadRequestException('Konfigurasi Odoo tidak ditemukan.');
    }
    this.assertWarehouseAccess(req, account.warehouseId);
    return account;
  }

  private async withSyncProgress(account: any) {
    if (!account) return null;
    const { warehouseId, isNonCommodity } = account;
    let syncProgress = this.syncProgress.get(
      warehouseId,
      isNonCommodity ? 'NON_COMMODITY' : 'COMMODITY',
    );

    // Not running in this process: fall back to the persisted status, ignoring stuck syncs
    if (!syncProgress) {
      const isRunning = isNonCommodity
        ? ['SYNCING', 'RUNNING'].includes(account.lastSyncDocumentsStatus) &&
          account.lastSyncDocumentsAt > new Date(Date.now() - 15 * 60 * 1000)
        : await this.repository.hasRecentRunningSync(warehouseId);
      if (isRunning) {
        syncProgress = {
          phase: 'CONNECTING',
          processed: 0,
          total: null,
          startedAt: account.lastSyncDocumentsAt,
        };
      }
    }

    return { ...this.sanitize(account), syncProgress };
  }

  private sanitize(account: any) {
    if (!account) return null;
    const { encryptedPassword, ...sanitized } = account;
    return sanitized;
  }
}
