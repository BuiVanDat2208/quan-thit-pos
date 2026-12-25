import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthUser } from './current-user.decorator';

export const StoreId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest();
    const headerStoreId = request.headers['x-store-id'] as string | undefined;
    if (headerStoreId && typeof headerStoreId === 'string' && headerStoreId.trim() !== '') {
      return headerStoreId.trim();
    }
    const queryStoreId = request.query?.storeId as string | undefined;
    if (queryStoreId && typeof queryStoreId === 'string' && queryStoreId.trim() !== '') {
      return queryStoreId.trim();
    }
    const user: AuthUser | undefined = request.user;
    if (user?.storeIds && user.storeIds.length > 0) {
      return user.storeIds[0];
    }
    return undefined;
  },
);
