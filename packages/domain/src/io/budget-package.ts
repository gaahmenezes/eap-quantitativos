/**
 * Pacote de quantitativos para orçamento (ADR-026): a revisão emitida vira uma planilha no formato de "planilha
 * orçamentária" que o InfoCustos já importa — títulos (linhas sem quantidade) viram etapas e subetapas pela numeração
 * da coluna Item, e linhas com quantidade viram itens ligados pelo código do serviço.
 * Só quantidades: nenhum preço, custo ou BDI sai daqui (regra 1 do projeto). Cada item leva a chave estável
 * (item da EAP × serviço) para atualizar o orçamento numa revisão seguinte.
 */
import { Decimal } from 'decimal.js';

export interface BudgetWbsNode { id: string; parentId: string | null; code: string; title: string; nodeType: string; position: number }
export interface BudgetQuantity { wbsItemId: string; serviceId: string; unit: string; total: string }
export interface BudgetService { code: string; description: string }

/** Cabeçalhos reconhecidos pelo importador do InfoCustos (papéis item, código, descrição, unidade, quantidade). */
export const BUDGET_COLUMNS = ['Item', 'Código', 'Descrição', 'Unidade', 'Quantidade', 'Item da EAP', 'Chave EAP'] as const;
export type BudgetRow = [item: string, code: string | null, description: string, unit: string | null, quantity: string | null, wbsItem: string | null, key: string | null];

export interface BudgetPackage {
  rows: BudgetRow[];
  /** Etapas (nível 1 da EAP), subetapas (um item da EAP com seu caminho) e itens (item da EAP × serviço). */
  counts: { stages: number; substages: number; items: number; skippedZero: number };
}

/**
 * Etapa = agrupador de 1º nível da EAP. Subetapa = cada item quantificável, com o caminho abaixo da etapa
 * ("Torre A › Estrutura › Estrutura de concreto armado"), porque o InfoCustos tem só dois níveis. Itens = serviços
 * do item da EAP, em ordem de código. Quantidade zero não sai (o importador a leria como título).
 */
export function buildBudgetPackage(nodes: readonly BudgetWbsNode[], quantities: readonly BudgetQuantity[], services: ReadonlyMap<string, BudgetService>): BudgetPackage {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, BudgetWbsNode[]>();
  for (const n of nodes) { const k = n.parentId && byId.has(n.parentId) ? n.parentId : null; children.set(k, [...(children.get(k) ?? []), n]); }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position || a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));
  const byItem = new Map<string, BudgetQuantity[]>();
  let skippedZero = 0;
  for (const q of quantities) {
    if (new Decimal(q.total).isZero()) { skippedZero++; continue; }
    byItem.set(q.wbsItemId, [...(byItem.get(q.wbsItemId) ?? []), q]);
  }
  const svc = (id: string) => services.get(id) ?? { code: '', description: '(serviço sem rótulo)' };
  const rows: BudgetRow[] = [];
  const counts = { stages: 0, substages: 0, items: 0, skippedZero };

  // itens da EAP com quantidade abaixo de um nó (em ordem)
  const itemsUnder = (n: BudgetWbsNode, path: string[]): { node: BudgetWbsNode; path: string[] }[] => {
    if (n.nodeType === 'ITEM') return byItem.has(n.id) ? [{ node: n, path: [...path, n.title] }] : [];
    return (children.get(n.id) ?? []).flatMap((c) => itemsUnder(c, [...path, n.title]));
  };
  const emitItem = (prefix: string, node: BudgetWbsNode) => {
    const qs = [...byItem.get(node.id)!].sort((a, b) => svc(a.serviceId).code.localeCompare(svc(b.serviceId).code, 'pt-BR', { numeric: true }) || a.unit.localeCompare(b.unit));
    qs.forEach((q, i) => {
      const s = svc(q.serviceId);
      rows.push([`${prefix}.${i + 1}`, s.code || null, s.description, q.unit, new Decimal(q.total).toFixed(), `${node.code} ${node.title}`, `${node.id}:${q.serviceId}`]);
      counts.items++;
    });
  };

  let stage = 0;
  // itens quantificáveis soltos na raiz entram numa etapa "Serviços gerais"
  const roots = children.get(null) ?? [];
  const looseItems = roots.filter((r) => r.nodeType === 'ITEM' && byItem.has(r.id));
  const groups: { title: string; items: { node: BudgetWbsNode; path: string[] }[] }[] = [];
  for (const r of roots) if (r.nodeType !== 'ITEM') groups.push({ title: `${r.code} ${r.title}`, items: (children.get(r.id) ?? []).flatMap((c) => itemsUnder(c, [])) });
  if (looseItems.length) groups.push({ title: 'Serviços gerais', items: looseItems.map((n) => ({ node: n, path: [n.title] })) });
  for (const g of groups) {
    if (!g.items.length) continue;
    stage++; counts.stages++;
    rows.push([String(stage), null, g.title, null, null, null, null]);
    g.items.forEach((it, k) => {
      counts.substages++;
      const prefix = `${stage}.${k + 1}`;
      rows.push([prefix, null, `${it.node.code} ${it.path.join(' › ')}`.slice(0, 200), null, null, `${it.node.code} ${it.node.title}`, it.node.id]);
      emitItem(prefix, it.node);
    });
  }
  return { rows, counts };
}

/** Rótulo gravado na revisão ("CÓDIGO descrição") separado em código e descrição. */
export function splitServiceLabel(label: string): BudgetService {
  const m = /^(\S+)\s+(.*)$/.exec(label.trim());
  return m ? { code: m[1]!, description: m[2]! } : { code: label.trim(), description: label.trim() };
}
