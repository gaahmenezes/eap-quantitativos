import { describe, expect, it } from 'vitest';
import { diffDwgItems, dwgDetail, dwgQuantity, DwgFileError, matchDwgItems, parseDwgTakeoff, type DwgItem } from './takeoff.js';

/** Arquivo como o DWG Quant salva (js/levantamento.mjs → serializar), com faixas e pontos que não interessam aqui. */
const file = (itens: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ formato: 'quantitativos-dwg/levantamento', versao: 1, arquivo: 'ARQ-PL-01 R00.dwg', impressao: 'ab12'.repeat(16), itens, ...extra });
const meio = { id: 'k1', nome: 'Meio-fio', medida: 'comprimento', origem: 'selecao', comprimento: 125430.5, area: 0, perimetro: 0, unidades: 12, grupos: [{ camada: 'MEIO-FIO', tipo: 'Polilinha', quantidade: 12 }], faixas: [[10, 22]], regra: [{ camada: 'MEIO-FIO', tipo: 'Polilinha' }] };
const piso = { id: 'k2', nome: 'Piso intertravado', medida: 'area', origem: 'selecao', comprimento: 0, area: 3.25e9, perimetro: 0, unidades: 4, grupos: [{ camada: 'PISO', tipo: 'Hachura', quantidade: 4 }], faixas: [] };
const pv = { id: 'k3', nome: 'PV', medida: 'quantidade', origem: 'selecao', comprimento: 0, area: 0, perimetro: 0, unidades: 7, grupos: [{ camada: 'PV', tipo: 'Bloco', quantidade: 7 }] };

describe('leitura do levantamento do DWG Quant', () => {
  it('lê os itens, descarta inválidos e guarda arquivo e impressão digital', () => {
    const r = parseDwgTakeoff(file([meio, piso, pv, { nome: 'sem medida' }, { ...pv, id: 'k4', unidades: -1 }]));
    expect(r).toMatchObject({ arquivo: 'ARQ-PL-01 R00.dwg', impressao: 'ab12'.repeat(16), discarded: 2 });
    expect(r.itens.map((i) => [i.id, i.nome, i.medida])).toEqual([['k1', 'Meio-fio', 'comprimento'], ['k2', 'Piso intertravado', 'area'], ['k3', 'PV', 'quantidade']]);
    expect(r.itens[0]!.regra).toEqual([{ camada: 'MEIO-FIO', tipo: 'Polilinha' }]);
    expect(r.itens[0]).not.toHaveProperty('faixas');
  });
  it('recusa o que não é levantamento ou é de versão mais nova', () => {
    expect(() => parseDwgTakeoff('{')).toThrow(DwgFileError);
    expect(() => parseDwgTakeoff(JSON.stringify({ itens: [] }))).toThrow(/não é um levantamento do DWG Quant/);
    expect(() => parseDwgTakeoff(file([], { versao: 2 }))).toThrow(/versão mais nova/);
  });
  it('ids repetidos ficam únicos', () => {
    const r = parseDwgTakeoff(file([pv, { ...pv, nome: 'PV 2' }]));
    expect(new Set(r.itens.map((i) => i.id)).size).toBe(2);
  });
});

describe('conversão pela unidade do desenho', () => {
  const [m, a, q] = parseDwgTakeoff(file([meio, piso, pv])).itens as [DwgItem, DwgItem, DwgItem];
  it('comprimento × fator, área × fator², contagem sem conversão', () => {
    expect(dwgQuantity(m, 'mm')).toBe('125.4305');
    expect(dwgQuantity(m, 'cm')).toBe('1254.305');
    expect(dwgQuantity(m, 'm')).toBe('125430.5');
    expect(dwgQuantity(a, 'mm')).toBe('3250');
    expect(dwgQuantity(q, 'mm')).toBe('7');
  });
  it('detalhe para a memória: a regra ou o que a seleção pegou', () => {
    expect(dwgDetail(m)).toBe('regra: MEIO-FIO · Polilinha');
    expect(dwgDetail(a)).toBe('PISO · Hachura (4)');
  });
});

describe('revisão nova do desenho', () => {
  const r0 = parseDwgTakeoff(file([meio, piso, pv])).itens;
  it('casa pelo id; sem id igual (modelo reaplicado), pelo nome', () => {
    const novo = parseDwgTakeoff(file([{ ...pv, id: 'n1' }, { ...meio, id: 'n2', comprimento: 130000 }, { ...piso, id: 'k2' }, { ...pv, id: 'n9', nome: 'Boca de lobo', unidades: 3 }])).itens;
    expect(matchDwgItems(r0, novo)).toEqual([2, 0, 1, null]);
    const d = diffDwgItems(r0, novo, 'mm', 'mm');
    expect(d.counts).toEqual({ added: 1, removed: 0, changed: 1, unchanged: 2 });
    expect(d.rows.find((x) => x.status === 'changed')).toMatchObject({ nome: 'Meio-fio', changes: [{ field: 'Quantidade (m)', before: '125.4305', after: '130' }] });
  });
  it('item que sumiu do desenho é retirado', () => {
    const d = diffDwgItems(r0, r0.slice(0, 2), 'mm', 'mm');
    expect(d.rows.at(-1)).toMatchObject({ status: 'removed', nome: 'PV' });
  });
});
