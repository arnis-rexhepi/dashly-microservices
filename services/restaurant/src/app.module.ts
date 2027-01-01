import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { AdminModule } from './admin/admin.module.js';
import { BoardModule } from './board/board.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { AuthGuard } from './common/auth.js';
import { ErrorFilter } from './common/error.filter.js';
import { createValidationPipe } from './common/validation.js';
import { CoreModule, type AppDependencies } from './core.module.js';
import { MediaModule } from './media/media.module.js';
import { PartnerModule } from './partner/partner.module.js';
import { QuotesModule } from './quotes/quotes.module.js';

/** The whole service. Auth, validation and the error shape apply to every route. */
@Module({})
export class AppModule {
  static register(deps: AppDependencies): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(deps),
        CatalogModule,
        PartnerModule,
        BoardModule,
        QuotesModule,
        AdminModule,
        MediaModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_PIPE, useFactory: createValidationPipe },
        { provide: APP_FILTER, useFactory: () => new ErrorFilter() },
      ],
    };
  }
}
