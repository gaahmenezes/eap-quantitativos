import { z } from 'zod';
import { email } from './auth.js';

export const orgRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export const projectRoleSchema = z.enum(['COORDINATOR', 'EDITOR', 'VIEWER']);

export const createInvitationSchema = z.object({ email, role: orgRoleSchema });
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const updateMemberRoleSchema = z.object({ role: orgRoleSchema });

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: z.infer<typeof orgRoleSchema>;
  status: 'ACTIVE' | 'DISABLED';
}

export interface InvitationDto {
  id: string;
  email: string;
  role: z.infer<typeof orgRoleSchema>;
  expiresAt: string;
  acceptedAt: string | null;
  /** Presente apenas na resposta de criação: o token não é armazenado em claro. */
  token?: string;
}

/** URL do ambiente (navegador e Node têm); o pacote não depende dos tipos de nenhum dos dois. */
declare const URL: new (v: string) => { protocol: string; hostname: string; username: string; password: string; hash: string; toString(): string };
/** Endereço de outro sistema: https (ou http só em localhost, para desenvolvimento), sem usuário/senha embutidos. */
export const externalUrlSchema = z.string().trim().max(300).refine((v) => {
  try {
    const u = new URL(v);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return (u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password;
  } catch { return false; }
}, 'Informe um endereço https:// completo (ex.: https://infocustos-civil.onrender.com).');
export const updateOrganizationSettingsSchema = z.object({ infocustosUrl: externalUrlSchema.nullable() });
export type UpdateOrganizationSettingsInput = z.infer<typeof updateOrganizationSettingsSchema>;
export interface OrganizationSettingsDto { id: string; name: string; infocustosUrl: string | null; version: number }
/** Endereço normalizado: sem fragmento nem barra final. */
export const normalizeExternalUrl = (v: string) => { const u = new URL(v.trim()); u.hash = ''; return u.toString().replace(/\/+$/, ''); };
