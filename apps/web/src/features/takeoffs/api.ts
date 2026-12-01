import { useQuery } from '@tanstack/react-query';
import type { TakeoffDetailDto, TakeoffListItemDto } from '@eapq/contracts';
import { api } from '../../lib/api';

export const takeoffKeys = {
  all: (p: string) => ['project', p, 'dwg-takeoffs'] as const,
  list: (p: string, archived: boolean) => ['project', p, 'dwg-takeoffs', 'list', archived] as const,
  detail: (p: string, id: string) => ['project', p, 'dwg-takeoffs', 'detail', id] as const,
};
export const useTakeoffs = (p: string, archived = false) =>
  useQuery({ queryKey: takeoffKeys.list(p, archived), queryFn: () => api<TakeoffListItemDto[]>('GET', `/projects/${p}/dwg-takeoffs${archived ? '?archived=true' : ''}`) });
export const useTakeoff = (p: string, id: string) => useQuery({ queryKey: takeoffKeys.detail(p, id), queryFn: () => api<TakeoffDetailDto>('GET', `/projects/${p}/dwg-takeoffs/${id}`) });

export const TAKEOFF_STATUS_LABEL = { DRAFT: 'não lançado', LAUNCHED: 'lançado', PENDING: 'alterado — lançar de novo' } as const;
export const UNIT_LABEL = { mm: 'milímetro (mm)', cm: 'centímetro (cm)', m: 'metro (m)' } as const;
export const MEDIDA_LABEL = { comprimento: 'Comprimento', area: 'Área', quantidade: 'Quantidade' } as const;
