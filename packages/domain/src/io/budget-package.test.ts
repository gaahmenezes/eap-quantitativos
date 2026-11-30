import { describe, expect, it } from 'vitest';
import { buildBudgetPackage, splitServiceLabel, type BudgetWbsNode } from './budget-package.js';

const n = (id: string, parentId: string | null, code: string, title: string, nodeType = 'GROUP', position = 0): BudgetWbsNode => ({ id, parentId, code, title, nodeType, position });
// EAP: 01 Torres › 01.01 Torre A › 01.01.01 Estrutura › 01.01.01.001 Estrutura de concreto (item); 01.01.02 Pisos › 01.01.02.001 Piso (item)
const nodes = [
  n('t', null, '01', 'Torres residenciais'), n('a', 't', '01.01', 'Torre A'),
  n('e', 'a', '01.01.01', 'Estrutura'), n('ec', 'e', '01.01.01.001', 'Estrutura de concreto armado', 'ITEM'),
  n('p', 'a', '01.01.02', 'Pisos', 'GROUP', 1), n('pc', 'p', '01.01.02.001', 'Revestimento cerâmico de piso', 'ITEM'),
  n('ac', null, '02', 'Áreas comuns', 'GROUP', 1), n('sem', 'ac', '02.001', 'Paisagismo', 'ITEM'),
  n('solto', null, '03', 'Mobilização', 'ITEM', 2),
];
const services = new Map([['conc', { code: 'EST.001', description: 'Concreto estrutural' }], ['aco', { code: 'EST.002', description: 'Armadura de aço' }], ['piso', { code: 'REV.004', description: 'Piso cerâmico assentado' }], ['mob', { code: 'ADM.001', description: 'Mobilização de canteiro' }]]);

describe('pacote de quantitativos para orçamento (formato InfoCustos)', () => {
  const pkg = buildBudgetPackage(nodes, [
    { wbsItemId: 'ec', serviceId: 'aco', unit: 'kg', total: '1200.5' },
    { wbsItemId: 'ec', serviceId: 'conc', unit: 'm³', total: '18.3622' },
    { wbsItemId: 'pc', serviceId: 'piso', unit: 'm²', total: '92.44158' },
    { wbsItemId: 'sem', serviceId: 'piso', unit: 'm²', total: '0' },
    { wbsItemId: 'solto', serviceId: 'mob', unit: 'vb', total: '1' },
  ], services);

  it('etapa = 1º nível da EAP; subetapa = item da EAP com o caminho; itens = serviços, sem preço', () => {
    expect(pkg.rows).toEqual([
      ['1', null, '01 Torres residenciais', null, null, null, null],
      ['1.1', null, '01.01.01.001 Torre A › Estrutura › Estrutura de concreto armado', null, null, '01.01.01.001 Estrutura de concreto armado', 'ec'],
      ['1.1.1', 'EST.001', 'Concreto estrutural', 'm³', '18.3622', '01.01.01.001 Estrutura de concreto armado', 'ec:conc'],
      ['1.1.2', 'EST.002', 'Armadura de aço', 'kg', '1200.5', '01.01.01.001 Estrutura de concreto armado', 'ec:aco'],
      ['1.2', null, '01.01.02.001 Torre A › Pisos › Revestimento cerâmico de piso', null, null, '01.01.02.001 Revestimento cerâmico de piso', 'pc'],
      ['1.2.1', 'REV.004', 'Piso cerâmico assentado', 'm²', '92.44158', '01.01.02.001 Revestimento cerâmico de piso', 'pc:piso'],
      ['2', null, 'Serviços gerais', null, null, null, null],
      ['2.1', null, '03 Mobilização', null, null, '03 Mobilização', 'solto'],
      ['2.1.1', 'ADM.001', 'Mobilização de canteiro', 'vb', '1', '03 Mobilização', 'solto:mob'],
    ]);
    // "02 Áreas comuns" só tinha quantidade zero: não vira etapa vazia
    expect(pkg.counts).toEqual({ stages: 2, substages: 3, items: 4, skippedZero: 1 });
  });
  it('rótulo do serviço gravado na revisão', () => {
    expect(splitServiceLabel('REV.004 Piso cerâmico assentado')).toEqual({ code: 'REV.004', description: 'Piso cerâmico assentado' });
  });
});
