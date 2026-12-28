import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable, from, lastValueFrom } from 'rxjs';
import { WarehouseContextService } from './warehouse-context.service';

/**
 * PrismaService scopes User and Warehouse queries to the active warehouse.
 * On management endpoints a super admin works across all warehouses, so their
 * handlers run without that scope. Other roles stay scoped.
 */
@Injectable()
export class SuperAdminScopeInterceptor implements NestInterceptor {
  constructor(private readonly warehouseContext: WarehouseContextService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const { user } = context.switchToHttp().getRequest();
    if (user?.role?.name !== 'SUPER_ADMIN') {
      return next.handle();
    }
    return from(
      this.warehouseContext.runUnscoped(() => lastValueFrom(next.handle())),
    );
  }
}
