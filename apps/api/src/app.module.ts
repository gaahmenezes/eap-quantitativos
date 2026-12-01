import { Global, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AccessGuard } from './common/auth/access.guard.js';
import { SessionService } from './common/auth/session.service.js';
import { ProblemFilter } from './common/problem.filter.js';
import { APP_CONFIG, type AppConfig } from './config.js';
import { HealthController } from './health.controller.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { OrganizationsModule } from './modules/organizations/organizations.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { StructureModule } from './modules/structure/structure.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { InfrastructureModule } from './modules/infrastructure/infrastructure.module.js';
import { ConstructiveModule } from './modules/constructive/constructive.module.js';
import { LibraryModule } from './modules/library/library.module.js';
import { WbsTemplatesModule } from './modules/wbs-templates/wbs-templates.module.js';
import { WbsModule } from './modules/wbs/wbs.module.js';
import { FormulasModule } from './modules/formulas/formulas.module.js';
import { SheetsModule } from './modules/sheets/sheets.module.js';
import { SchedulesModule } from './modules/schedules/schedules.module.js';
import { WorkbooksModule } from './modules/workbooks/workbooks.module.js';
import { TakeoffsModule } from './modules/takeoffs/takeoffs.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';
import { MeasurementsModule } from './modules/measurements/measurements.module.js';
import { ConsolidationModule } from './modules/consolidation/consolidation.module.js';
import { RevisionsModule } from './modules/revisions/revisions.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { ImportsModule } from './modules/imports/imports.module.js';
import { ExportsModule } from './modules/exports/exports.module.js';
import { PrismaService } from './prisma/prisma.service.js';

@Global()
@Module({})
class CoreModule {
  static forConfig(config: AppConfig) {
    return {
      module: CoreModule,
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService, SessionService],
      exports: [APP_CONFIG, PrismaService, SessionService],
    };
  }
}

function requestId(req: Request & { id?: string }, res: Response, next: NextFunction) {
  const incoming = req.header('x-request-id');
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

@Module({})
export class AppModule implements NestModule {
  static forConfig(config: AppConfig) {
    return {
      module: AppModule,
      imports: [
        CoreModule.forConfig(config),
        // Limite global generoso; rotas de autenticação têm limites próprios.
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'default', ttl: 60_000, limit: 600 }],
          skipIf: () => !config.RATE_LIMIT_ENABLED,
        }),
        AuditModule,
        AuthModule,
        OrganizationsModule,
        ProjectsModule,
        StructureModule,
        CatalogModule,
        InfrastructureModule,
        ConstructiveModule,
        LibraryModule,
        WbsTemplatesModule,
        WbsModule,
        FormulasModule,
        MeasurementsModule,
        SheetsModule,
        SchedulesModule,
        WorkbooksModule,
        TakeoffsModule,
        TasksModule,
        OperationsModule,
        ConsolidationModule,
        RevisionsModule,
        DocumentsModule,
        ImportsModule,
        ExportsModule,
      ],
      controllers: [HealthController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestId).forRoutes('*path');
  }
}
