import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  archiveTakeoffSchema, createTakeoffSchema, launchTakeoffSchema, listSheetsQuery, takeoffRevisionSchema, updateTakeoffSchema,
  type CreateTakeoffInput, type TakeoffRevisionInput, type UpdateTakeoffInput,
} from '@eapq/contracts';
import { actorOf, type AuthContext } from '../../common/auth/auth-context.js';
import { Auth, ProjectPermission } from '../../common/auth/decorators.js';
import { IfMatch } from '../../common/if-match.js';
import { uuidPipe, ZodPipe } from '../../common/zod.pipe.js';
import { TakeoffsService } from './takeoffs.service.js';

const P = 'projectId';

@Controller('projects/:projectId/dwg-takeoffs')
export class TakeoffsController {
  constructor(private readonly svc: TakeoffsService) {}

  @Get()
  @ProjectPermission('project.read')
  list(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Query(new ZodPipe(listSheetsQuery)) q: z.infer<typeof listSheetsQuery>) {
    return this.svc.list(a.organizationId, p, q);
  }

  @Post()
  @ProjectPermission('project.content.edit')
  create(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Body(new ZodPipe(createTakeoffSchema)) b: CreateTakeoffInput) {
    return this.svc.create(actorOf(a), p, b);
  }

  @Get(':id')
  @ProjectPermission('project.read')
  detail(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string) {
    return this.svc.detail(a.organizationId, p, id);
  }

  @Patch(':id')
  @ProjectPermission('project.content.edit')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string, @IfMatch() v: number, @Body(new ZodPipe(updateTakeoffSchema)) b: UpdateTakeoffInput) {
    await this.svc.update(actorOf(a), p, id, v, b);
  }

  /** Revisão nova do desenho: diferenças, sem gravar. */
  @Post(':id/revision-preview')
  @ProjectPermission('project.read')
  @HttpCode(200)
  revisionPreview(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string, @Body(new ZodPipe(takeoffRevisionSchema)) b: TakeoffRevisionInput) {
    return this.svc.revisionPreview(a.organizationId, p, id, b);
  }

  @Post(':id/revision')
  @ProjectPermission('project.content.edit')
  @HttpCode(204)
  async revision(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string, @IfMatch() v: number, @Body(new ZodPipe(takeoffRevisionSchema)) b: TakeoffRevisionInput) {
    await this.svc.applyRevision(actorOf(a), p, id, v, b);
  }

  @Post(':id/launch')
  @ProjectPermission('project.content.edit')
  @HttpCode(200)
  launch(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string, @IfMatch() v: number, @Body(new ZodPipe(launchTakeoffSchema)) b: z.infer<typeof launchTakeoffSchema>) {
    return this.svc.launch(actorOf(a), p, id, v, b.reason);
  }

  @Post(':id/archive')
  @ProjectPermission('project.content.edit')
  @HttpCode(204)
  async archive(@Auth() a: AuthContext, @Param(P, uuidPipe) p: string, @Param('id', uuidPipe) id: string, @IfMatch() v: number, @Body(new ZodPipe(archiveTakeoffSchema)) b: z.infer<typeof archiveTakeoffSchema>) {
    await this.svc.archive(actorOf(a), p, id, v, b.reason);
  }
}
