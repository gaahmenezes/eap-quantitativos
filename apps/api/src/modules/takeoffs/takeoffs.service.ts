/**
 * Levantamentos do DWG (F14.2, ADR-027): itens medidos no DWG Quant, com destino (item da EAP × serviço × âncora)
 * por item; lançar gera medições (método DWG) pela sincronização genérica de medições de origem (owned.ts). Uma revisão
 * nova do desenho troca os itens, preservando destino e chave dos itens casados (id, depois nome).
 */
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  AnchorInput, CreateTakeoffInput, MemoryDto, TakeoffDetailDto, TakeoffItemDto, TakeoffLaunchResultDto, TakeoffListItemDto, TakeoffMemoryDto,
  TakeoffRevisionInput, TakeoffRevisionPreviewDto, TakeoffStatus, UpdateTakeoffInput,
} from '@eapq/contracts';
import { convert, diffDwgItems, DWG_BASE_UNIT, dwgDetail, dwgQuantity, dwgRawValue, sameDimension, type DrawingUnit, type DwgItem } from '@eapq/domain';
import type { Actor } from '../../common/auth/auth-context.js';
import { AppError, conflict, notFound, versionConflict } from '../../common/errors.js';
import { assertProjectEditable } from '../../common/project-guard.js';
import type { DwgTakeoff, Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { loadUnits, type OrgUnit } from '../formulas/units.js';
import { anchorLabel, loadContext, type AnchorFields, type MeasurementCtx } from '../measurements/context.js';
import { invalid, lock, MeasurementsService } from '../measurements/measurements.service.js';
import { syncOwnedMeasurements, type OwnedPlan } from '../measurements/owned.js';

const TX = { timeout: 60_000 } as const;

/** Item gravado: o que o DWG Quant mediu + a chave estável no EAP + o destino escolhido. */
export interface StoredItem extends DwgItem { key: string; dest: { wbsNodeId: string | null; serviceId: string | null; anchor: AnchorInput | null } | null }

const itemsOf = (t: Pick<DwgTakeoff, 'items'>) => t.items as unknown as StoredItem[];
const keyFor = (it: DwgItem, used: Set<string>) => { let k = it.id.slice(0, 60); let n = 2; while (used.has(k)) k = `${it.id.slice(0, 56)}-${n++}`; used.add(k); return k; };
/** Impressão digital do que o lançamento grava (unidade, itens com valores e destinos). */
const contentHash = (t: Pick<DwgTakeoff, 'drawingUnit' | 'items'>) => createHash('sha256').update(JSON.stringify([t.drawingUnit, itemsOf(t).map((i) => [i.key, i.medida, i.comprimento, i.area, i.unidades, i.dest])])).digest('hex');
const fingerprint = (m: MemoryDto) => JSON.stringify([m.method, m.dwg?.item.raw ?? null, m.dwg?.drawingUnit ?? null, m.dwg?.impressao ?? null, m.result]);
const statusOf = (t: Pick<DwgTakeoff, 'launchedHash' | 'drawingUnit' | 'items'>): TakeoffStatus => (!t.launchedHash ? 'DRAFT' : t.launchedHash === contentHash(t) ? 'LAUNCHED' : 'PENDING');

@Injectable()
export class TakeoffsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly measurements: MeasurementsService) {}

  private async takeoff(tx: Tx, organizationId: string, projectId: string, id: string) {
    const t = await tx.dwgTakeoff.findFirst({ where: { id, projectId, organizationId } });
    if (!t) throw notFound('Levantamento do DWG');
    return t;
  }

  async create(actor: Actor, projectId: string, input: CreateTakeoffInput) {
    return this.prisma.$transaction(async (tx) => {
      await assertProjectEditable(tx, actor.organizationId, projectId);
      const used = new Set<string>();
      const items: StoredItem[] = input.levantamento.itens.map((it) => ({ ...it, key: keyFor(it, used), dest: null }));
      const t = await tx.dwgTakeoff.create({ data: {
        organizationId: actor.organizationId, projectId, title: input.title, fileName: input.levantamento.fileName, drawingFile: input.levantamento.arquivo,
        fingerprint: input.levantamento.impressao, drawingUnit: input.drawingUnit, items: items as unknown as Prisma.InputJsonValue, createdById: actor.userId,
      } });
      await this.audit.record(tx, actor, { projectId, entityType: 'DwgTakeoff', entityId: t.id, action: 'CREATE', after: { title: t.title, fileName: t.fileName, drawingFile: t.drawingFile, fingerprint: t.fingerprint, drawingUnit: t.drawingUnit, items: items.length } });
      return { id: t.id };
    }, TX);
  }

  /** Destinos válidos: item quantificável ativo da EAP, serviço da organização compatível com a medida, âncora do empreendimento. */
  private async checkDestinations(tx: Tx, organizationId: string, projectId: string, items: StoredItem[], units: OrgUnit[], ctx: MeasurementCtx | null) {
    const dests = items.filter((i) => i.dest);
    const wbsIds = [...new Set(dests.map((i) => i.dest!.wbsNodeId).filter((x): x is string => !!x))];
    const svcIds = [...new Set(dests.map((i) => i.dest!.serviceId).filter((x): x is string => !!x))];
    const [nodes, svcs] = await Promise.all([
      tx.wbsNode.findMany({ where: { id: { in: wbsIds }, projectId, organizationId } }),
      tx.service.findMany({ where: { id: { in: svcIds }, organizationId, OR: [{ projectId: null }, { projectId }] }, include: { unit: true } }),
    ]);
    const node = new Map(nodes.map((n) => [n.id, n])); const svc = new Map(svcs.map((s) => [s.id, s]));
    for (const it of dests) {
      const d = it.dest!;
      if (d.wbsNodeId) {
        const n = node.get(d.wbsNodeId);
        if (!n) throw notFound('Item da EAP');
        if (n.archivedAt || n.nodeType !== 'ITEM') throw invalid(`“${it.nome}”: escolha um item quantificável ativo da EAP.`, `items.${it.key}`);
      }
      if (d.serviceId) {
        const s = svc.get(d.serviceId);
        if (!s) throw notFound('Serviço');
        if (s.archivedAt) throw invalid(`“${it.nome}”: o serviço ${s.code} está arquivado.`, `items.${it.key}`);
        const base = units.find((u) => u.symbol === DWG_BASE_UNIT[it.medida]); const target = units.find((u) => u.id === s.unitId);
        if (base && target && !sameDimension(base.dimension, target.dimension)) throw invalid(`“${it.nome}” mede ${it.medida === 'area' ? 'área' : it.medida} (${base.symbol}); o serviço ${s.code} é em ${target.symbol}.`, `items.${it.key}`);
      }
      if (d.anchor && ctx) await this.measurements.checkAnchor(tx, projectId, this.measurements.anchorFields(d.anchor), ctx);
    }
  }

  async update(actor: Actor, projectId: string, id: string, version: number, input: UpdateTakeoffInput) {
    await this.prisma.$transaction(async (tx) => {
      await assertProjectEditable(tx, actor.organizationId, projectId);
      const t = await this.takeoff(tx, actor.organizationId, projectId, id);
      if (t.archivedAt) throw conflict('ARCHIVED', 'Levantamento arquivado não pode ser alterado.');
      const items = itemsOf(t).map((i) => ({ ...i }));
      if (input.destinations) {
        const byKey = new Map(items.map((i) => [i.key, i]));
        for (const d of input.destinations) {
          const it = byKey.get(d.key);
          if (!it) throw invalid(`Item inexistente no levantamento: ${d.key}.`, 'destinations');
          it.dest = d.wbsNodeId || d.serviceId || d.anchor ? { wbsNodeId: d.wbsNodeId, serviceId: d.serviceId, anchor: d.anchor } : null;
        }
        const units = await loadUnits(tx, actor.organizationId);
        const ctx = items.some((i) => i.dest?.anchor) ? await loadContext(tx, projectId) : null;
        await this.checkDestinations(tx, actor.organizationId, projectId, items, units, ctx);
      }
      const r = await tx.dwgTakeoff.updateMany({ where: { id, version }, data: {
        ...(input.title !== undefined && { title: input.title }), ...(input.drawingUnit !== undefined && { drawingUnit: input.drawingUnit }),
        ...(input.destinations && { items: items as unknown as Prisma.InputJsonValue }), version: { increment: 1 },
      } });
      if (r.count === 0) throw versionConflict();
      await this.audit.record(tx, actor, { projectId, entityType: 'DwgTakeoff', entityId: id, action: 'UPDATE', before: { title: t.title, drawingUnit: t.drawingUnit }, after: { title: input.title ?? t.title, drawingUnit: input.drawingUnit ?? t.drawingUnit, ...(input.destinations && { destined: items.filter((i) => i.dest).length }) } });
    }, TX);
  }

  /** Itens da versão nova, com chave e destino herdados dos itens casados. */
  private revised(t: DwgTakeoff, input: TakeoffRevisionInput) {
    const before = itemsOf(t);
    const unitAfter = (input.drawingUnit ?? t.drawingUnit) as DrawingUnit;
    const d = diffDwgItems(before, input.levantamento.itens, t.drawingUnit as DrawingUnit, unitAfter);
    const used = new Set<string>(d.matches.filter((m): m is number => m !== null).map((m) => before[m]!.key));
    const items: StoredItem[] = input.levantamento.itens.map((it, k) => {
      const m = d.matches[k];
      return m !== null && m !== undefined ? { ...it, key: before[m]!.key, dest: before[m]!.dest } : { ...it, key: keyFor(it, used), dest: null };
    });
    const kept = d.matches.filter((m) => m !== null && before[m]!.dest).length;
    return { d, items, unitAfter, kept, lost: before.filter((b) => b.dest).length - kept };
  }

  async revisionPreview(organizationId: string, projectId: string, id: string, input: TakeoffRevisionInput): Promise<TakeoffRevisionPreviewDto> {
    const t = await this.takeoff(this.prisma, organizationId, projectId, id);
    const { d, kept, lost } = this.revised(t, input);
    return {
      counts: d.counts, keptDestinations: kept, lostDestinations: lost, sameFile: !!t.fingerprint && t.fingerprint === input.levantamento.impressao,
      rows: d.rows.filter((r) => r.status !== 'unchanged').slice(0, 300).map((r) => ({ status: r.status as 'added' | 'removed' | 'changed', nome: r.nome, changes: r.changes })),
    };
  }

  async applyRevision(actor: Actor, projectId: string, id: string, version: number, input: TakeoffRevisionInput) {
    await this.prisma.$transaction(async (tx) => {
      await assertProjectEditable(tx, actor.organizationId, projectId);
      const t = await this.takeoff(tx, actor.organizationId, projectId, id);
      if (t.archivedAt) throw conflict('ARCHIVED', 'Levantamento arquivado não pode ser alterado.');
      const { d, items, unitAfter } = this.revised(t, input);
      const r = await tx.dwgTakeoff.updateMany({ where: { id, version }, data: {
        fileName: input.levantamento.fileName, drawingFile: input.levantamento.arquivo, fingerprint: input.levantamento.impressao, drawingUnit: unitAfter,
        items: items as unknown as Prisma.InputJsonValue, version: { increment: 1 },
      } });
      if (r.count === 0) throw versionConflict();
      await this.audit.record(tx, actor, { projectId, entityType: 'DwgTakeoff', entityId: id, action: 'UPDATE', reason: `Revisão do desenho: ${input.levantamento.arquivo ?? input.levantamento.fileName}`.slice(0, 500),
        before: { drawingFile: t.drawingFile, fingerprint: t.fingerprint, items: itemsOf(t).length }, after: { drawingFile: input.levantamento.arquivo, fingerprint: input.levantamento.impressao, items: items.length, ...d.counts } });
    }, TX);
  }

  /** Lança os itens com destino completo como medições (método DWG); itens sem destino ficam de fora e são contados. */
  async launch(actor: Actor, projectId: string, id: string, version: number, reason?: string | null): Promise<TakeoffLaunchResultDto> {
    return this.prisma.$transaction(async (tx) => {
      await assertProjectEditable(tx, actor.organizationId, projectId);
      await lock(tx, projectId);
      const t = await this.takeoff(tx, actor.organizationId, projectId, id);
      if (t.version !== version) throw versionConflict();
      if (t.archivedAt) throw conflict('ARCHIVED', 'Levantamento arquivado não pode ser lançado.');
      const items = itemsOf(t);
      const ready = items.filter((i) => i.dest?.wbsNodeId && i.dest.serviceId && i.dest.anchor);
      const partial = items.filter((i) => i.dest && !ready.includes(i));
      if (partial.length) throw new AppError(422, 'TAKEOFF_INCOMPLETE', 'Destino incompleto', `Complete o destino de ${partial.length} item(ns) (item da EAP, serviço e local) ou deixe-os sem destino.`, partial.slice(0, 50).map((i) => ({ path: `items.${i.key}`, message: i.nome })));
      if (!ready.length) throw invalid('Nenhum item tem destino: escolha o item da EAP, o serviço e o local de pelo menos um.', 'items');
      const units = await loadUnits(tx, actor.organizationId);
      const ctx = await loadContext(tx, projectId);
      await this.checkDestinations(tx, actor.organizationId, projectId, ready, units, ctx);
      const svcs = new Map((await tx.service.findMany({ where: { id: { in: [...new Set(ready.map((i) => i.dest!.serviceId!))] } }, include: { unit: true } })).map((s) => [s.id, s]));
      const unit = t.drawingUnit as DrawingUnit;
      const plans: OwnedPlan[] = ready.map((it) => {
        const s = svcs.get(it.dest!.serviceId!)!;
        const base = units.find((u) => u.symbol === DWG_BASE_UNIT[it.medida])!; const target = units.find((u) => u.id === s.unitId)!;
        const quantity = convert(dwgQuantity(it, unit), base, target);
        const dwg: TakeoffMemoryDto = { takeoffId: t.id, title: t.title, fileName: t.fileName, arquivo: t.drawingFile, impressao: t.fingerprint, drawingUnit: t.drawingUnit, item: { id: it.id, nome: it.nome, medida: it.medida, origem: it.origem, raw: dwgRawValue(it), detail: dwgDetail(it) }, total: quantity, unit: target.symbol };
        const memory: MemoryDto = {
          method: 'DWG', expression: it.medida === 'quantidade' ? 'contagem no desenho' : `valor do desenho × (${unit} → m)${it.medida === 'area' ? '²' : ''}`, inputs: [], substituted: null,
          resultBase: dwgQuantity(it, unit), resultBaseUnit: base.symbol, result: quantity, unit: target.symbol, formula: null, dwg,
        };
        return { key: it.key, label: `${s.code} — ${it.nome}`, wbsNodeId: it.dest!.wbsNodeId!, serviceId: s.id, anchor: this.measurements.anchorFields(it.dest!.anchor!), quantity, unitId: target.id, memory };
      });
      const out = await syncOwnedMeasurements(tx, actor, projectId,
        { kind: 'takeoff', id: t.id, title: t.title, sourceReference: `${t.drawingFile ?? t.fileName} (DWG Quant)`.slice(0, 300), documentId: null, inputs: { takeoffId: t.id, drawingUnit: t.drawingUnit, fingerprint: t.fingerprint, items: ready.map((i) => ({ key: i.key, id: i.id, nome: i.nome, medida: i.medida, raw: dwgRawValue(i) })) } as unknown as Prisma.InputJsonValue },
        plans, { ctx, measurements: this.measurements, audit: this.audit, reason: (reason ?? '').trim() || `Relançamento do levantamento do DWG "${t.title}"`, fingerprint });
      const done = await tx.dwgTakeoff.updateMany({ where: { id, version }, data: { launchedAt: new Date(), launchedHash: contentHash(t), version: { increment: 1 } } });
      if (done.count === 0) throw versionConflict();
      const result = { ...out, skipped: items.length - ready.length };
      await this.audit.record(tx, actor, { projectId, entityType: 'DwgTakeoff', entityId: id, action: 'LAUNCH', reason: reason ?? undefined, after: result });
      return result;
    }, TX);
  }

  async archive(actor: Actor, projectId: string, id: string, version: number, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await assertProjectEditable(tx, actor.organizationId, projectId);
      await lock(tx, projectId);
      const t = await this.takeoff(tx, actor.organizationId, projectId, id);
      if (t.archivedAt) return;
      const r = await tx.dwgTakeoff.updateMany({ where: { id, version }, data: { archivedAt: new Date(), launchedAt: null, launchedHash: null, version: { increment: 1 } } });
      if (r.count === 0) throw versionConflict();
      const active = await tx.measurement.findMany({ where: { takeoffId: id, archivedAt: null }, select: { id: true } });
      if (active.length) await tx.measurement.updateMany({ where: { id: { in: active.map((m) => m.id) } }, data: { archivedAt: new Date(), archiveReason: `Levantamento do DWG arquivado: ${reason}`.slice(0, 500), version: { increment: 1 } } });
      await this.audit.record(tx, actor, { projectId, entityType: 'DwgTakeoff', entityId: id, action: 'ARCHIVE', reason, after: { archivedMeasurements: active.length } });
    }, TX);
  }

  // ---------- leitura ----------
  private async listItems(organizationId: string, projectId: string, list: DwgTakeoff[]): Promise<TakeoffListItemDto[]> {
    const counts = new Map((await this.prisma.measurement.groupBy({ by: ['takeoffId'], where: { projectId, organizationId, takeoffId: { in: list.map((t) => t.id) }, archivedAt: null }, _count: { _all: true } })).map((c) => [c.takeoffId!, c._count._all]));
    return list.map((t) => ({
      id: t.id, title: t.title, fileName: t.fileName, drawingUnit: t.drawingUnit as TakeoffListItemDto['drawingUnit'], itemCount: itemsOf(t).length, destinedCount: itemsOf(t).filter((i) => i.dest).length,
      status: statusOf(t), launchedAt: t.launchedAt?.toISOString() ?? null, measurementCount: counts.get(t.id) ?? 0, archivedAt: t.archivedAt?.toISOString() ?? null, version: t.version, updatedAt: t.updatedAt.toISOString(),
    }));
  }

  async list(organizationId: string, projectId: string, q: { archived?: 'true' | 'false' }): Promise<TakeoffListItemDto[]> {
    const list = await this.prisma.dwgTakeoff.findMany({ where: { organizationId, projectId, archivedAt: q.archived === 'true' ? { not: null } : null }, orderBy: { updatedAt: 'desc' } });
    return this.listItems(organizationId, projectId, list);
  }

  async detail(organizationId: string, projectId: string, id: string): Promise<TakeoffDetailDto> {
    const t = await this.takeoff(this.prisma, organizationId, projectId, id);
    const items = itemsOf(t);
    const wbsIds = [...new Set(items.map((i) => i.dest?.wbsNodeId).filter((x): x is string => !!x))];
    const svcIds = [...new Set(items.map((i) => i.dest?.serviceId).filter((x): x is string => !!x))];
    const [[base], nodes, svcs, ms, ctx] = await Promise.all([
      this.listItems(organizationId, projectId, [t]),
      this.prisma.wbsNode.findMany({ where: { id: { in: wbsIds }, projectId }, select: { id: true, code: true, title: true } }),
      this.prisma.service.findMany({ where: { id: { in: svcIds }, organizationId }, select: { id: true, code: true, description: true, unit: { select: { symbol: true } } } }),
      this.prisma.measurement.findMany({ where: { takeoffId: id, archivedAt: null }, include: { service: { select: { unit: { select: { symbol: true } } } } } }),
      items.some((i) => i.dest?.anchor) ? loadContext(this.prisma, projectId) : Promise.resolve(null),
    ]);
    const node = new Map(nodes.map((n) => [n.id, n])); const svc = new Map(svcs.map((s) => [s.id, s]));
    const unit = t.drawingUnit as DrawingUnit;
    return {
      ...base!, arquivo: t.drawingFile, impressao: t.fingerprint,
      items: items.map((it): TakeoffItemDto => {
        const n = it.dest?.wbsNodeId ? node.get(it.dest.wbsNodeId) : undefined; const s = it.dest?.serviceId ? svc.get(it.dest.serviceId) : undefined;
        return {
          key: it.key, id: it.id, nome: it.nome, medida: it.medida, origem: it.origem, raw: dwgRawValue(it), quantity: dwgQuantity(it, unit), baseUnit: DWG_BASE_UNIT[it.medida], detail: dwgDetail(it),
          wbsNodeId: it.dest?.wbsNodeId ?? null, wbsLabel: n ? `${n.code} ${n.title}` : null, serviceId: it.dest?.serviceId ?? null, serviceLabel: s ? `${s.code} ${s.description}` : null, serviceUnit: s?.unit.symbol ?? null,
          anchor: it.dest?.anchor ?? null, anchorLabel: it.dest?.anchor && ctx ? anchorLabel(this.measurements.anchorFields(it.dest.anchor) as AnchorFields, ctx).label : null,
        };
      }),
      measurements: ms.map((m) => ({ key: m.takeoffKey!, measurementId: m.id, quantity: m.quantity.toString(), unit: m.service.unit.symbol, revision: m.currentNumber })),
    };
  }
}
