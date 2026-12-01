import { useQuery } from '@tanstack/react-query';
import type { OrganizationSettingsDto } from '@eapq/contracts';
import { api } from '../../lib/api';

export const orgSettingsKey = ['org-settings'] as const;
export const useOrgSettings = () => useQuery({ queryKey: orgSettingsKey, queryFn: () => api<OrganizationSettingsDto>('GET', '/organization/settings'), staleTime: 60_000 });
/** Tela de importação do InfoCustos (rota do aplicativo dele; nada é enviado por este link). */
export const infocustosImportUrl = (base: string) => `${base.replace(/\/+$/, '')}/#/importar`;
