import { z } from 'zod';
import { optionalText, requiredText } from './common.js';
import { anchorSchema, type AnchorInput } from './measurements.js';

/**
 * Levantamentos do DWG (F14.2, ADR-027): itens medidos no DWG Quant (.json "quantitativos-dwg/levantamento"),
 * já lidos e normalizados no navegador pelo domínio; aqui chegam só os campos que medem e identificam.
 */
const finite = z.number().finite().min(0).max(1e15);
const label = (max: number) => z.string().trim().max(max);
export const dwgItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  nome: requiredText(200),
  medida: z.enum(['comprimento', 'area', 'quantidade']),
  origem: z.enum(['selecao', 'medicao', 'regiao', 'liquida']),
  comprimento: finite, area: finite, unidades: finite,
  regra: z.array(z.object({ camada: label(120), tipo: label(60) })).max(50).nullable(),
  grupos: z.array(z.object({ camada: label(120), tipo: label(60), quantidade: z.number().finite().min(0) })).max(50),
});
export const dwgLevantamentoSchema = z.object({
  fileName: requiredText(200),
  arquivo: label(200).nullable(),
  impressao: z.string().trim().max(128).nullable(),
  itens: z.array(dwgItemSchema).min(1, 'O levantamento não tem itens.').max(2000),
});
export const DRAWING_UNIT_CODES = ['m', 'cm', 'mm'] as const;
export const createTakeoffSchema = z.object({
  title: requiredText(160),
  drawingUnit: z.enum(DRAWING_UNIT_CODES),
  levantamento: dwgLevantamentoSchema,
});
export type CreateTakeoffInput = z.infer<typeof createTakeoffSchema>;
export const takeoffDestinationSchema = z.object({
  key: z.string().trim().min(1).max(64),
  wbsNodeId: z.uuid().nullable(),
  serviceId: z.uuid().nullable(),
  anchor: anchorSchema.nullable(),
});
export const updateTakeoffSchema = z.object({
  title: requiredText(160).optional(),
  drawingUnit: z.enum(DRAWING_UNIT_CODES).optional(),
  destinations: z.array(takeoffDestinationSchema).max(2000).optional(),
});
export type UpdateTakeoffInput = z.infer<typeof updateTakeoffSchema>;
export const takeoffRevisionSchema = z.object({ drawingUnit: z.enum(DRAWING_UNIT_CODES).optional(), levantamento: dwgLevantamentoSchema });
export type TakeoffRevisionInput = z.infer<typeof takeoffRevisionSchema>;
export const launchTakeoffSchema = z.object({ reason: optionalText(500) });
export const archiveTakeoffSchema = z.object({ reason: requiredText(500) });

export type TakeoffStatus = 'DRAFT' | 'LAUNCHED' | 'PENDING';
export interface TakeoffListItemDto {
  id: string;
  title: string;
  fileName: string;
  drawingUnit: (typeof DRAWING_UNIT_CODES)[number];
  itemCount: number;
  destinedCount: number;
  status: TakeoffStatus;
  launchedAt: string | null;
  measurementCount: number;
  archivedAt: string | null;
  version: number;
  updatedAt: string;
}
export interface TakeoffItemDto {
  key: string;
  id: string;
  nome: string;
  medida: 'comprimento' | 'area' | 'quantidade';
  origem: 'selecao' | 'medicao' | 'regiao' | 'liquida';
  /** Valor na unidade do desenho e convertido (m, m² ou un). */
  raw: string;
  quantity: string;
  baseUnit: 'm' | 'm²' | 'un';
  detail: string;
  wbsNodeId: string | null;
  wbsLabel: string | null;
  serviceId: string | null;
  serviceLabel: string | null;
  serviceUnit: string | null;
  anchor: AnchorInput | null;
  anchorLabel: string | null;
}
export interface TakeoffDetailDto extends TakeoffListItemDto {
  arquivo: string | null;
  impressao: string | null;
  items: TakeoffItemDto[];
  measurements: { key: string; measurementId: string; quantity: string; unit: string; revision: number }[];
}
export interface TakeoffLaunchResultDto { created: number; revised: number; unchanged: number; archived: number; linkedServices: number; skipped: number }
export interface TakeoffRevisionPreviewDto {
  counts: Record<'added' | 'removed' | 'changed' | 'unchanged', number>;
  rows: { status: 'added' | 'removed' | 'changed'; nome: string; changes: { field: string; before: string; after: string }[] }[];
  /** Itens retirados que tinham destino (a medição deles será arquivada no próximo lançamento). */
  lostDestinations: number;
  keptDestinations: number;
  sameFile: boolean;
}
export interface TakeoffMemoryDto {
  takeoffId: string;
  title: string;
  fileName: string;
  arquivo: string | null;
  impressao: string | null;
  drawingUnit: string;
  item: { id: string; nome: string; medida: string; origem: string; raw: string; detail: string };
  total: string;
  unit: string;
}
