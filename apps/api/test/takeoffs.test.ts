/**
 * Levantamentos do DWG (F14.2, ADR-027): itens medidos no DWG Quant viram medições rastreáveis; a revisão nova do
 * desenho atualiza os itens (destinos preservados) e o relançamento revisa as medições.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCENARIO_B_HORIZONTAL, parseDwgTakeoff } from '@eapq/domain';
import type { MeasurementDetailDto, ServiceDto, StructureDto, TakeoffDetailDto, TakeoffRevisionPreviewDto } from '@eapq/contracts';
import { bootApp, newProject, signup, type Client } from './helpers.js';

const { app, prisma } = await bootApp();
afterAll(() => app.close());
const ifm = (v: number) => ({ 'If-Match': String(v) });
const svc = async (c: Client, code: string) => ((await c.get(`/api/catalog/services?q=${code}`).expect(200)).body.items as ServiceDto[]).find((s) => s.code === code)!;

/** .json como o DWG Quant salva (formato quantitativos-dwg/levantamento), lido pelo mesmo leitor do navegador. */
const dwg = (rev: 0 | 1) => {
  const itens = [
    { id: 'a1', nome: 'Meio-fio', medida: 'comprimento', origem: 'selecao', comprimento: rev ? 130000 : 125430.5, area: 0, unidades: 12, grupos: [{ camada: 'MEIO-FIO', tipo: 'Polilinha', quantidade: 12 }], regra: [{ camada: 'MEIO-FIO', tipo: 'Polilinha' }], faixas: [[0, 12]] },
    { id: 'a2', nome: 'Calçada', medida: 'area', origem: 'regiao', comprimento: 0, area: 4.5e8, unidades: 1, grupos: [], pontos: [0, 0, 1, 1] },
    ...(rev ? [] : [{ id: 'a3', nome: 'Postes', medida: 'quantidade', origem: 'selecao', comprimento: 0, area: 0, unidades: 9, grupos: [{ camada: 'ILUM', tipo: 'Bloco', quantidade: 9 }] }]),
    ...(rev ? [{ id: 'b9', nome: 'Rampas', medida: 'quantidade', origem: 'selecao', comprimento: 0, area: 0, unidades: 4, grupos: [] }] : []),
  ];
  const text = JSON.stringify({ formato: 'quantitativos-dwg/levantamento', versao: 1, arquivo: `URB-PL-03 R0${rev}.dwg`, impressao: (rev ? 'b' : 'a').repeat(64), itens });
  const p = parseDwgTakeoff(text);
  return { fileName: `URB-PL-03 R0${rev} - levantamento.json`, arquivo: p.arquivo, impressao: p.impressao, itens: p.itens };
};

describe('levantamento do DWG → medições', () => {
  let c: Client; let p: string; let id: string; let s: StructureDto;
  let guia: ServiceDto; let pav: ServiceDto; let poste: ServiceDto;
  let urb: string; let lot: string;
  const base = () => `/api/projects/${p}/dwg-takeoffs`;
  const detail = async () => (await c.get(`${base()}/${id}`).expect(200)).body as TakeoffDetailDto;

  beforeAll(async () => {
    c = await signup(app, 'Org DWG');
    p = (await c.post('/api/projects', { ...newProject(), classification: 'HORIZONTAL' }).expect(201)).body.id;
    await c.post(`/api/projects/${p}/structure/wizard/apply`, SCENARIO_B_HORIZONTAL).expect(201);
    s = (await c.get(`/api/projects/${p}/structure`).expect(200)).body;
    lot = s.nodes.find((n) => n.kind === 'LOT')!.id;
    [guia, pav, poste] = await Promise.all([svc(c, 'GUI.001'), svc(c, 'PAV.006'), svc(c, 'ILU.001')]);
    urb = (await c.post(`/api/projects/${p}/wbs/nodes`, { parentId: null, title: 'Urbanização', nodeType: 'ITEM' }).expect(201)).body.id;
  });

  it('importa o levantamento: itens, valores na unidade do desenho e convertidos', async () => {
    id = (await c.post(base(), { title: 'Urbanização — prancha 03', drawingUnit: 'mm', levantamento: dwg(0) }).expect(201)).body.id;
    const d = await detail();
    expect(d).toMatchObject({ status: 'DRAFT', itemCount: 3, destinedCount: 0, drawingUnit: 'mm', arquivo: 'URB-PL-03 R00.dwg', impressao: 'a'.repeat(64) });
    expect(d.items.map((i) => [i.nome, i.raw, i.quantity, i.baseUnit, i.detail])).toEqual([
      ['Meio-fio', '125430.5', '125.4305', 'm', 'regra: MEIO-FIO · Polilinha'],
      ['Calçada', '450000000', '450', 'm²', 'área por clique na prancha'],
      ['Postes', '9', '9', 'un', 'ILUM · Bloco (9)'],
    ]);
  });

  it('destino por item; serviço incompatível com a medida é recusado', async () => {
    let d = await detail();
    const [m, a] = d.items;
    const bad = await c.patch(`${base()}/${id}`, { destinations: [{ key: a!.key, wbsNodeId: urb, serviceId: guia.id, anchor: null }] }, ifm(d.version)).expect(422);
    expect(bad.body.errors[0].message).toMatch(/Calçada.*área.*GUI\.001 é em m/);
    const st = { kind: 'STRUCTURE_NODE', id: lot };
    await c.patch(`${base()}/${id}`, { destinations: [{ key: m!.key, wbsNodeId: urb, serviceId: guia.id, anchor: st }, { key: a!.key, wbsNodeId: urb, serviceId: pav.id, anchor: st }] }, ifm(d.version)).expect(204);
    d = await detail();
    expect(d.items[0]).toMatchObject({ wbsLabel: '01 Urbanização', serviceLabel: `GUI.001 ${guia.description}`, serviceUnit: 'm' });
    expect(d.items[0]!.anchorLabel).toBeTruthy();
    // destino pela metade bloqueia o lançamento
    await c.patch(`${base()}/${id}`, { destinations: [{ key: d.items[2]!.key, wbsNodeId: urb, serviceId: null, anchor: null }] }, ifm(d.version)).expect(204);
    d = await detail();
    const r = await c.post(`${base()}/${id}/launch`, {}, ifm(d.version)).expect(422);
    expect(r.body).toMatchObject({ code: 'TAKEOFF_INCOMPLETE', errors: [{ message: 'Postes' }] });
    await c.patch(`${base()}/${id}`, { destinations: [{ key: d.items[2]!.key, wbsNodeId: null, serviceId: null, anchor: null }] }, ifm(d.version)).expect(204);
  });

  it('lança: uma medição por item com destino, memória com arquivo, impressão digital e regra; só pelo levantamento', async () => {
    let d = await detail();
    const res = (await c.post(`${base()}/${id}/launch`, {}, ifm(d.version)).expect(200)).body;
    expect(res).toMatchObject({ created: 2, revised: 0, archived: 0, skipped: 1 });
    d = await detail();
    expect(d).toMatchObject({ status: 'LAUNCHED', measurementCount: 2 });
    expect(d.measurements.map((m) => [m.quantity, m.unit]).sort()).toEqual([['125.4305', 'm'], ['450', 'm²']]);
    const mid = d.measurements.find((m) => m.unit === 'm')!.measurementId;
    const md = (await c.get(`/api/projects/${p}/measurements/${mid}`).expect(200)).body as MeasurementDetailDto;
    expect(md.takeoff).toEqual({ id, title: 'Urbanização — prancha 03' });
    expect(md.current).toMatchObject({ method: 'DWG', sourceReference: 'URB-PL-03 R00.dwg (DWG Quant)' });
    expect(md.current.memory.dwg).toMatchObject({ arquivo: 'URB-PL-03 R00.dwg', impressao: 'a'.repeat(64), drawingUnit: 'mm', item: { nome: 'Meio-fio', raw: '125430.5', detail: 'regra: MEIO-FIO · Polilinha' }, total: '125.4305', unit: 'm' });
    // medição do levantamento não se edita à mão
    const e = await c.post(`/api/projects/${p}/measurements/${mid}/revisions`, { calc: { method: 'MANUAL', value: '1', unit: 'm' }, reason: 'teste' }, ifm(md.version)).expect(409);
    expect(e.body.code).toBe('DWG_OWNED');
    await expect(prisma.$executeRaw`UPDATE measurement SET "takeoffKey" = 'x' WHERE id = ${mid}::uuid`).rejects.toThrow(/não muda/);
  });

  it('revisão nova do desenho: prévia das diferenças; aplicar preserva destinos; relançar revisa e arquiva', async () => {
    let d = await detail();
    const prev = (await c.post(`${base()}/${id}/revision-preview`, { levantamento: dwg(1) }).expect(200)).body as TakeoffRevisionPreviewDto;
    expect(prev).toMatchObject({ counts: { added: 1, removed: 1, changed: 1, unchanged: 1 }, keptDestinations: 2, lostDestinations: 0, sameFile: false });
    expect(prev.rows).toEqual([
      { status: 'changed', nome: 'Meio-fio', changes: [{ field: 'Quantidade (m)', before: '125.4305', after: '130' }] },
      { status: 'added', nome: 'Rampas', changes: [] },
      { status: 'removed', nome: 'Postes', changes: [] },
    ]);
    await c.post(`${base()}/${id}/revision`, { levantamento: dwg(1) }, ifm(d.version)).expect(204);
    d = await detail();
    expect(d).toMatchObject({ status: 'PENDING', arquivo: 'URB-PL-03 R01.dwg', itemCount: 3 });
    expect(d.items.map((i) => [i.nome, i.quantity, i.serviceLabel?.slice(0, 7) ?? null])).toEqual([['Meio-fio', '130', 'GUI.001'], ['Calçada', '450', 'PAV.006'], ['Rampas', '4', null]]);
    // rampas com destino; relançar revisa o meio-fio e cria as rampas
    await c.patch(`${base()}/${id}`, { destinations: [{ key: d.items[2]!.key, wbsNodeId: urb, serviceId: poste.id, anchor: { kind: 'STRUCTURE_NODE', id: lot } }] }, ifm(d.version)).expect(204);
    d = await detail();
    const res = (await c.post(`${base()}/${id}/launch`, { reason: 'Prancha 03 R01' }, ifm(d.version)).expect(200)).body;
    expect(res).toMatchObject({ created: 1, revised: 2, unchanged: 0, archived: 0, skipped: 0 });
    d = await detail();
    expect(d.measurements.map((m) => [m.quantity, m.unit, m.revision]).sort()).toEqual([['130', 'm', 2], ['4', 'un', 1], ['450', 'm²', 2]]);
    expect(await prisma.auditLog.count({ where: { entityType: 'DwgTakeoff', entityId: id, action: 'LAUNCH' } })).toBe(2);
  });

  it('arquivar arquiva as medições; outra organização não vê nem altera', async () => {
    const intruder = await signup(app, 'Org Intrusa DWG');
    await intruder.get(`${base()}/${id}`).expect(404);
    await intruder.post(`${base()}/${id}/revision-preview`, { levantamento: dwg(1) }).expect(404);
    const ip = (await intruder.post('/api/projects', newProject()).expect(201)).body.id;
    await intruder.get(`/api/projects/${ip}/dwg-takeoffs/${id}`).expect(404);
    const iid = (await intruder.post(`/api/projects/${ip}/dwg-takeoffs`, { title: 'x', drawingUnit: 'm', levantamento: dwg(0) }).expect(201)).body.id;
    const iv = ((await intruder.get(`/api/projects/${ip}/dwg-takeoffs/${iid}`).expect(200)).body as TakeoffDetailDto);
    // destino com item da EAP de outra organização: tratado como inexistente
    await intruder.patch(`/api/projects/${ip}/dwg-takeoffs/${iid}`, { destinations: [{ key: iv.items[0]!.key, wbsNodeId: urb, serviceId: null, anchor: null }] }, ifm(iv.version)).expect(404);
    const d = await detail();
    await c.post(`${base()}/${id}/archive`, { reason: 'Projeto substituído' }, ifm(d.version)).expect(204);
    expect(await prisma.measurement.count({ where: { takeoffId: id, archivedAt: null } })).toBe(0);
    await expect(prisma.$executeRaw`DELETE FROM dwg_takeoff WHERE id = ${id}::uuid`).rejects.toThrow(/não são apagados/);
  });
});
