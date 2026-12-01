import { expect, test, type Page } from '@playwright/test';
import { SCENARIO_B_HORIZONTAL } from '@eapq/domain';

const SHOTS = process.env['E2E_SHOTS_DIR'];
const uid = () => Math.random().toString(36).slice(2, 8).toUpperCase();

async function apiCall(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(async ({ method, path, body }) => {
    const csrf = (await (await fetch('/api/auth/me')).json()).csrfToken;
    const r = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }, { method, path, body });
}

/** .json como o DWG Quant salva em "Salvar levantamento (.json)" (formato quantitativos-dwg/levantamento). */
const levantamento = (rev: 0 | 1) => JSON.stringify({
  formato: 'quantitativos-dwg/levantamento', versao: 1, arquivo: `URB-PL-03 R0${rev}.dwg`, impressao: (rev ? 'b' : 'a').repeat(64),
  itens: [
    { id: 'a1', nome: 'Meio-fio', medida: 'comprimento', origem: 'selecao', comprimento: rev ? 130000 : 125430.5, area: 0, unidades: 12, grupos: [{ camada: 'MEIO-FIO', tipo: 'Polilinha', quantidade: 12 }], regra: [{ camada: 'MEIO-FIO', tipo: 'Polilinha' }], faixas: [[0, 12]] },
    { id: 'a2', nome: 'Calçada', medida: 'area', origem: 'regiao', comprimento: 0, area: 4.5e8, unidades: 1, grupos: [], pontos: [0, 0, 1, 1] },
  ],
});

test('levantamento do DWG: importar o .json, destino por item, lançar e atualizar pela revisão nova do desenho', async ({ page }) => {
  await page.goto('/criar-conta');
  await page.getByLabel('Nome da organização').fill('Construtora E2E DWG');
  await page.getByLabel('Seu nome').fill('Ana Ribeiro');
  await page.getByLabel('E-mail').fill(`f14-${uid()}@teste.com.br`);
  await page.getByLabel('Senha').fill('senha-e2e-segura-12345');
  await page.getByRole('button', { name: 'Criar organização' }).click();
  await expect(page.getByRole('heading', { name: /Olá/ })).toBeVisible();
  const p = (await apiCall(page, 'POST', '/projects', { code: `URB-${uid()}`, name: 'Loteamento Prancha 03', classification: 'HORIZONTAL' })).id as string;
  await apiCall(page, 'POST', `/projects/${p}/structure/wizard/apply`, SCENARIO_B_HORIZONTAL);
  await apiCall(page, 'POST', `/projects/${p}/wbs/nodes`, { parentId: null, title: 'Urbanização', nodeType: 'ITEM' });
  const r0 = { name: 'URB-PL-03 R00 - levantamento.json', mimeType: 'application/json', buffer: Buffer.from(levantamento(0)) };
  const r1 = { name: 'URB-PL-03 R01 - levantamento.json', mimeType: 'application/json', buffer: Buffer.from(levantamento(1)) };

  await page.goto(`/empreendimentos/${p}`);
  await page.getByRole('link', { name: 'Levantamentos do DWG', exact: true }).click();
  await page.getByRole('button', { name: 'Importar levantamento' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Levantamento do DWG Quant (.json)').setInputFiles(r0);
  await expect(d).toContainText('2 item(ns) do desenho URB-PL-03 R00.dwg');
  await expect(d.getByLabel('Título')).toHaveValue('URB-PL-03 R00');
  await d.getByLabel('Unidade do desenho').selectOption('mm');
  await d.getByRole('button', { name: 'Importar' }).click();
  await expect(page.getByRole('heading', { name: 'URB-PL-03 R00' })).toBeVisible();
  const itens = page.getByRole('region', { name: 'Itens do levantamento' });
  await expect(itens.getByRole('row', { name: /Meio-fio regra: MEIO-FIO · Polilinha Comprimento 125,4305 m/ })).toBeVisible();
  await expect(itens.getByRole('row', { name: /Calçada .* Área 450 m²/ })).toBeVisible();

  // destino do meio-fio: item da EAP, serviço GUI.001 (m) e o primeiro lote
  await itens.getByLabel('Selecionar Meio-fio').check();
  await page.getByRole('button', { name: 'Definir destino (1)' }).click();
  await d.getByLabel('Item da EAP').selectOption({ label: '01 Urbanização' });
  await d.getByLabel('Buscar serviço').fill('GUI.001');
  const servico = d.getByLabel('Serviço', { exact: true });
  const guia = servico.locator('option', { hasText: 'GUI.001' });
  await expect(guia).toHaveCount(1);
  await servico.selectOption((await guia.getAttribute('value'))!);
  await d.getByLabel('Filtrar', { exact: true }).fill('Lote');
  await d.getByLabel('Âncora', { exact: true }).selectOption({ index: 0 });
  await d.getByRole('button', { name: 'Aplicar destino' }).click();
  await expect(d).toBeHidden();
  await expect(itens.getByRole('row', { name: /Meio-fio/ })).toContainText('01 Urbanização');
  await expect(itens.getByRole('row', { name: /Meio-fio/ })).toContainText('GUI.001');

  await page.getByRole('button', { name: 'Lançar quantitativos' }).click();
  await expect(page.getByText(/Lançamento concluído: 1 criada\(s\).*1 item\(ns\) sem destino ficaram de fora/)).toBeVisible();
  await expect(itens.getByRole('row', { name: /Meio-fio/ })).toContainText('revisão 1');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/f14-dwg.png`, fullPage: true });

  // revisão nova do desenho: diferenças, aplicar, relançar
  await page.getByRole('button', { name: 'Revisão nova do desenho' }).click();
  await d.getByLabel('Levantamento novo (.json)').setInputFiles(r1);
  await d.getByRole('button', { name: 'Ver diferenças' }).click();
  const diff = d.getByRole('region', { name: 'Diferenças da revisão do desenho' });
  await expect(diff).toContainText('0 novo(s) · 1 alterado(s) · 0 retirado(s) · 1 igual(is)');
  await expect(diff).toContainText('Quantidade (m): 125.4305 → 130');
  await d.getByRole('button', { name: 'Aplicar revisão' }).click();
  await expect(d).toBeHidden();
  await expect(page.getByText('alterado — lançar de novo').first()).toBeVisible();
  await expect(page.getByText('Desenho URB-PL-03 R01.dwg')).toBeVisible();
  await page.getByRole('button', { name: 'Lançar quantitativos' }).click();
  await expect(page.getByText(/Lançamento concluído: 0 criada\(s\), 1 revisada\(s\)/)).toBeVisible();
  await expect(itens.getByRole('row', { name: /Meio-fio/ })).toContainText('130 m');
  await expect(itens.getByRole('row', { name: /Meio-fio/ })).toContainText('revisão 2');
});
