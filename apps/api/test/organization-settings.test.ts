/** Integrações da organização: endereço do InfoCustos para o botão "Abrir no InfoCustos" (F14.3). */
import { afterAll, describe, expect, it } from 'vitest';
import type { OrganizationSettingsDto } from '@eapq/contracts';
import { bootApp, inviteAndJoin, signup } from './helpers.js';

const { app, prisma } = await bootApp();
afterAll(() => app.close());
const ifm = (v: number) => ({ 'If-Match': String(v) });

describe('endereço do InfoCustos da organização', () => {
  it('administrador grava (normalizado), com auditoria e bloqueio otimista; membro só lê', async () => {
    const c = await signup(app, 'Org Integração');
    let s = (await c.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto;
    expect(s).toMatchObject({ infocustosUrl: null, version: 1 });
    await c.patch('/api/organization/settings', { infocustosUrl: 'https://infocustos-civil.onrender.com/#/orcamentos' }, ifm(s.version)).expect(204);
    s = (await c.get('/api/organization/settings').expect(200)).body;
    expect(s).toMatchObject({ infocustosUrl: 'https://infocustos-civil.onrender.com', version: 2 });
    await c.patch('/api/organization/settings', { infocustosUrl: null }, ifm(1)).expect(409);
    expect(await prisma.auditLog.count({ where: { entityType: 'Organization', entityId: s.id, action: 'UPDATE' } })).toBe(1);
    const member = await inviteAndJoin(app, c, 'MEMBER');
    expect(((await member.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto).infocustosUrl).toBe('https://infocustos-civil.onrender.com');
    await member.patch('/api/organization/settings', { infocustosUrl: null }, ifm(s.version)).expect(403);
  });

  it('só https (ou localhost): recusa javascript:, http público e usuário/senha no endereço', async () => {
    const c = await signup(app, 'Org Integração 2');
    const v = ((await c.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto).version;
    for (const bad of ['javascript:alert(1)', 'http://infocustos.exemplo.com', 'https://user:senha@infocustos.exemplo.com', 'infocustos.exemplo.com', 'ftp://x.com']) {
      const r = await c.patch('/api/organization/settings', { infocustosUrl: bad }, ifm(v)).expect(422);
      expect(r.body.errors[0].message).toMatch(/https:\/\//);
    }
    await c.patch('/api/organization/settings', { infocustosUrl: 'http://localhost:8000' }, ifm(v)).expect(204);
    // o banco também recusa esquema perigoso
    const org = (await c.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto;
    await expect(prisma.$executeRaw`UPDATE organization SET "infocustosUrl" = 'javascript:alert(1)' WHERE id = ${org.id}::uuid`).rejects.toThrow();
  });

  it('cada organização vê só o seu endereço', async () => {
    const a = await signup(app, 'Org A Integração'); const b = await signup(app, 'Org B Integração');
    const va = ((await a.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto).version;
    await a.patch('/api/organization/settings', { infocustosUrl: 'https://a.exemplo.com.br' }, ifm(va)).expect(204);
    expect(((await b.get('/api/organization/settings').expect(200)).body as OrganizationSettingsDto).infocustosUrl).toBeNull();
  });
});
