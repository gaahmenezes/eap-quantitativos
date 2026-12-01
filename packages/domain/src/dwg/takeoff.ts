/**
 * Levantamento do DWG Quant (ADR-027): o aplicativo de desenho (projeto quantitativos-dwg, roda só no navegador) salva
 * os itens medidos num .json "quantitativos-dwg/levantamento". Aqui: leitura e validação desse arquivo, conversão pela
 * unidade do desenho (o arquivo guarda os valores na unidade do desenho, sem dizer qual é) e casamento dos itens
 * entre duas versões do levantamento (revisão nova do desenho). Puro, sem IO; quantidades em decimal.
 */
import { Decimal } from 'decimal.js';

export const DWG_FORMAT = 'quantitativos-dwg/levantamento';
export const DWG_MAX_VERSION = 1;
export const DWG_MAX_ITEMS = 2000;
/** Unidade do desenho → metro. */
export const DRAWING_UNITS = { m: '1', cm: '0.01', mm: '0.001' } as const;
export type DrawingUnit = keyof typeof DRAWING_UNITS;
export type DwgMeasure = 'comprimento' | 'area' | 'quantidade';
export const DWG_MEASURE_LABEL: Record<DwgMeasure, string> = { comprimento: 'Comprimento', area: 'Área', quantidade: 'Quantidade' };
/** Unidade base do que o item mede, depois da conversão (para escolher serviço compatível). */
export const DWG_BASE_UNIT: Record<DwgMeasure, 'm' | 'm²' | 'un'> = { comprimento: 'm', area: 'm²', quantidade: 'un' };

/** Item normalizado: só o que identifica e mede (sem as faixas de seleção nem os pontos, que ficam no desenho). */
export interface DwgItem {
  id: string;
  nome: string;
  medida: DwgMeasure;
  origem: 'selecao' | 'medicao' | 'regiao' | 'liquida';
  comprimento: number;
  area: number;
  unidades: number;
  /** Regra (camada × tipo de elemento) que o item reaplica numa revisão nova do desenho. */
  regra: { camada: string; tipo: string }[] | null;
  /** O que a seleção pegou, por camada e tipo (rastreio). */
  grupos: { camada: string; tipo: string; quantidade: number }[];
}
export interface DwgTakeoffFile { arquivo: string | null; impressao: string | null; itens: DwgItem[] }

export class DwgFileError extends Error {}

const ORIGENS = new Set(['selecao', 'medicao', 'regiao', 'liquida']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Lê o texto do .json salvo pelo DWG Quant. Itens inválidos são descartados e contados. */
export function parseDwgTakeoff(text: string): DwgTakeoffFile & { discarded: number } {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new DwgFileError('O arquivo não é um levantamento válido (JSON ilegível).'); }
  const r = o as { formato?: unknown; versao?: unknown; itens?: unknown; arquivo?: unknown; impressao?: unknown } | null;
  if (!r || r.formato !== DWG_FORMAT || !Array.isArray(r.itens)) throw new DwgFileError('O arquivo não é um levantamento do DWG Quant (Salvar levantamento .json).');
  if (typeof r.versao === 'number' && r.versao > DWG_MAX_VERSION) throw new DwgFileError('O levantamento foi salvo por uma versão mais nova do DWG Quant.');
  if (r.itens.length > DWG_MAX_ITEMS) throw new DwgFileError(`O levantamento tem mais de ${DWG_MAX_ITEMS} itens.`);
  const itens: DwgItem[] = [];
  const ids = new Set<string>();
  let discarded = 0;
  r.itens.forEach((raw, i) => {
    const it = raw as Record<string, unknown>;
    const nome = str(it?.['nome'], 200);
    const medida = it?.['medida'] as DwgMeasure;
    const [c, a, u] = [num(it?.['comprimento']), num(it?.['area']), num(it?.['unidades'])];
    if (!nome || !(medida in DWG_MEASURE_LABEL) || c === null || a === null || u === null || c < 0 || a < 0 || u < 0) { discarded++; return; }
    let id = str(it['id'], 64) || `item-${i + 1}`;
    while (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    const regra = Array.isArray(it['regra']) ? (it['regra'] as Record<string, unknown>[]).map((g) => ({ camada: str(g?.['camada'], 120), tipo: str(g?.['tipo'], 60) })).filter((g) => g.camada || g.tipo).slice(0, 50) : null;
    const grupos = Array.isArray(it['grupos']) ? (it['grupos'] as Record<string, unknown>[]).map((g) => ({ camada: str(g?.['camada'], 120), tipo: str(g?.['tipo'], 60), quantidade: num(g?.['quantidade']) ?? 0 })).slice(0, 50) : [];
    const origem = ORIGENS.has(it['origem'] as string) ? (it['origem'] as DwgItem['origem']) : 'selecao';
    itens.push({ id, nome, medida, origem, comprimento: c, area: a, unidades: u, regra: regra?.length ? regra : null, grupos });
  });
  return { arquivo: str(r.arquivo, 200) || null, impressao: str(r.impressao, 128) || null, itens, discarded };
}

/** Valor do item na medida escolhida, convertido para m, m² ou un. Decimal (texto), sem arredondar além de 10 casas. */
export function dwgQuantity(item: Pick<DwgItem, 'medida' | 'comprimento' | 'area' | 'unidades'>, unit: DrawingUnit): string {
  const f = new Decimal(DRAWING_UNITS[unit]);
  if (item.medida === 'quantidade') return new Decimal(item.unidades).toFixed();
  if (item.medida === 'area') return new Decimal(item.area).times(f).times(f).toDecimalPlaces(10).toFixed();
  return new Decimal(item.comprimento).times(f).toDecimalPlaces(10).toFixed();
}

/** Valor como o desenho guarda (unidade do desenho), para a memória de cálculo. */
export function dwgRawValue(item: Pick<DwgItem, 'medida' | 'comprimento' | 'area' | 'unidades'>): string {
  const v = item.medida === 'area' ? item.area : item.medida === 'quantidade' ? item.unidades : item.comprimento;
  return new Decimal(v).toFixed();
}

/** Descrição curta do que o item pegou no desenho. */
export function dwgDetail(item: Pick<DwgItem, 'origem' | 'regra' | 'grupos'>): string {
  if (item.regra?.length) return `regra: ${item.regra.map((g) => `${g.camada} · ${g.tipo}`).join('; ')}`;
  if (item.origem === 'medicao') return 'medição por pontos na prancha';
  if (item.origem === 'regiao') return 'área por clique na prancha';
  if (item.origem === 'liquida') return 'área líquida (soma e desconto de áreas)';
  return item.grupos.length ? item.grupos.map((g) => `${g.camada} · ${g.tipo} (${g.quantidade})`).join('; ') : 'seleção';
}

export type DwgRowStatus = 'added' | 'removed' | 'changed' | 'unchanged';
export interface DwgDiffRow { status: DwgRowStatus; before: number | null; after: number | null; nome: string; changes: { field: string; before: string; after: string }[] }

/**
 * Casa os itens da versão nova com os da atual: pelo id do item (mesma sessão do DWG Quant) e, sem ele, pelo nome
 * (o "Aplicar modelo" do DWG Quant recria os itens com os mesmos nomes numa revisão nova do desenho).
 */
export function matchDwgItems(before: readonly Pick<DwgItem, 'id' | 'nome'>[], after: readonly Pick<DwgItem, 'id' | 'nome'>[]): (number | null)[] {
  const used = new Set<number>();
  const byId = new Map(before.map((b, i) => [b.id, i]));
  const out: (number | null)[] = after.map((a) => { const i = byId.get(a.id); if (i !== undefined && !used.has(i)) { used.add(i); return i; } return null; });
  const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  after.forEach((a, k) => {
    if (out[k] !== null) return;
    const i = before.findIndex((b, j) => !used.has(j) && norm(b.nome) === norm(a.nome));
    if (i >= 0) { used.add(i); out[k] = i; }
  });
  return out;
}

export function diffDwgItems(before: readonly DwgItem[], after: readonly DwgItem[], unitBefore: DrawingUnit, unitAfter: DrawingUnit) {
  const matches = matchDwgItems(before, after);
  const rows: DwgDiffRow[] = [];
  after.forEach((a, k) => {
    const m = matches[k];
    if (m === null || m === undefined) { rows.push({ status: 'added', before: null, after: k, nome: a.nome, changes: [] }); return; }
    const b = before[m]!;
    const changes: DwgDiffRow['changes'] = [];
    if (b.medida !== a.medida) changes.push({ field: 'Medida', before: DWG_MEASURE_LABEL[b.medida], after: DWG_MEASURE_LABEL[a.medida] });
    const qb = dwgQuantity(b, unitBefore); const qa = dwgQuantity(a, unitAfter);
    if (!new Decimal(qb).equals(qa)) changes.push({ field: `Quantidade (${DWG_BASE_UNIT[a.medida]})`, before: qb, after: qa });
    if (b.nome !== a.nome) changes.push({ field: 'Nome', before: b.nome, after: a.nome });
    rows.push({ status: changes.length ? 'changed' : 'unchanged', before: m, after: k, nome: a.nome, changes });
  });
  const used = new Set(matches.filter((x): x is number => x !== null));
  before.forEach((b, i) => { if (!used.has(i)) rows.push({ status: 'removed', before: i, after: null, nome: b.nome, changes: [] }); });
  const counts = { added: 0, removed: 0, changed: 0, unchanged: 0 } as Record<DwgRowStatus, number>;
  for (const r of rows) counts[r.status]++;
  return { matches, rows, counts };
}
