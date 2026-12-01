import { useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { DRAWING_UNIT_CODES, type AnchorInput, type ServiceDto, type TakeoffDetailDto, type TakeoffLaunchResultDto, type TakeoffRevisionPreviewDto, type WbsDto } from '@eapq/contracts';
import { projectPermissions } from '@eapq/domain';
import { Breadcrumbs, PageHeader } from '../../app/shell';
import { EntityHistory } from '../../components/entity-history';
import { useAction } from '../../components/ui/actions';
import { Button } from '../../components/ui/button';
import { ErrorState, Loading, Notice } from '../../components/ui/feedback';
import { SelectField, TextField } from '../../components/ui/field';
import { SidePanel } from '../../components/ui/panel';
import { api, errorMessage } from '../../lib/api';
import { fmtDateTime, fmtQty } from '../../lib/format';
import { useSession } from '../auth/session';
import { useServices } from '../library/api';
import { mKeys } from '../measurements/api';
import { AnchorPicker } from '../measurements/measurement-form';
import { useProject } from '../projects/api';
import { STATUS_TONE } from '../sheets/api';
import { MEDIDA_LABEL, TAKEOFF_STATUS_LABEL, takeoffKeys, UNIT_LABEL, useTakeoff } from './api';
import { readDwgFile } from './takeoffs-page';

export function TakeoffEditorPage() {
  const { projectId = '', takeoffId = '' } = useParams();
  const { me } = useSession();
  const project = useProject(projectId);
  const t = useTakeoff(projectId, takeoffId);
  // resultado do último lançamento: sobrevive à recriação do editor quando a versão muda
  const [launched, setLaunched] = useState<TakeoffLaunchResultDto | null>(null);
  if (project.isPending || t.isPending) return <Loading />;
  if (project.isError) return <ErrorState message={errorMessage(project.error)} />;
  if (t.isError) return <ErrorState message={errorMessage(t.error)} onRetry={() => t.refetch()} />;
  const p = project.data;
  const canEdit = projectPermissions(me!.orgRole, p.myProjectRole).has('project.content.edit') && p.status === 'ACTIVE' && !t.data.archivedAt;
  return (
    <>
      <Breadcrumbs items={[{ label: 'Empreendimentos', to: '/empreendimentos' }, { label: p.name, to: `/empreendimentos/${p.id}` }, { label: 'Levantamentos do DWG', to: `/empreendimentos/${p.id}/desenhos` }, { label: t.data.title }]} />
      <Editor key={t.data.version} projectId={p.id} t={t.data} canEdit={canEdit} launched={launched} onLaunched={setLaunched} />
    </>
  );
}

type Dest = { wbsNodeId: string | null; serviceId: string | null; anchor: AnchorInput | null };

function Editor({ projectId, t, canEdit, launched, onLaunched }: { projectId: string; t: TakeoffDetailDto; canEdit: boolean; launched: TakeoffLaunchResultDto | null; onLaunched: (r: TakeoffLaunchResultDto | null) => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [destOpen, setDestOpen] = useState(false);
  const [revOpen, setRevOpen] = useState(false);
  const act = useAction([takeoffKeys.all(projectId), mKeys.all(projectId)]);
  const base = `/projects/${projectId}/dwg-takeoffs/${t.id}`;
  const measured = new Map(t.measurements.map((m) => [m.key, m]));
  const toggle = (k: string) => setSelected((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const setDest = (keys: string[], d: Dest | null) => act.run(() => api('PATCH', base, { body: { destinations: keys.map((key) => ({ key, wbsNodeId: d?.wbsNodeId ?? null, serviceId: d?.serviceId ?? null, anchor: d?.anchor ?? null })) }, version: t.version }));
  const sel = t.items.filter((i) => selected.has(i.key));
  const medidas = new Set(sel.map((i) => i.medida));
  return (
    <>
      <PageHeader title={t.title} actions={canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setRevOpen(true)}>Revisão nova do desenho</Button>
          <Button variant="primary" busy={act.pending} disabled={!t.destinedCount} onClick={async () => { onLaunched(null); const r = await act.run(() => api<TakeoffLaunchResultDto>('POST', `${base}/launch`, { body: {}, version: t.version })); if (r && r !== true) onLaunched(r); }}>Lançar quantitativos</Button>
        </div>
      )}>
        <span className={`mr-2 rounded-md px-1.5 py-0.5 text-[12px] ${STATUS_TONE[t.status]}`}>{TAKEOFF_STATUS_LABEL[t.status]}</span>
        Desenho <strong>{t.arquivo ?? '—'}</strong> · arquivo {t.fileName}{t.impressao && <span className="ml-1 font-mono text-[11.5px] text-muted" title="Impressão digital SHA-256 do desenho, registrada pelo DWG Quant">{t.impressao.slice(0, 12)}…</span>}
        {t.launchedAt && <> · lançado em {fmtDateTime(t.launchedAt)}</>}
      </PageHeader>
      {act.error && <div className="mb-3"><Notice tone="danger">{act.error}</Notice></div>}
      {launched && t.status === 'LAUNCHED' && <div className="mb-3"><Notice tone="ok">Lançamento concluído: {launched.created} criada(s), {launched.revised} revisada(s), {launched.unchanged} sem mudança, {launched.archived} arquivada(s){launched.skipped > 0 && ` · ${launched.skipped} item(ns) sem destino ficaram de fora`}.</Notice></div>}
      {t.status === 'PENDING' && <div className="mb-3"><Notice tone="warn">O levantamento mudou depois do último lançamento (destinos, unidade ou revisão do desenho). Lance de novo para atualizar os quantitativos.</Notice></div>}

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="w-56">
          <SelectField label="Unidade do desenho" value={t.drawingUnit} disabled={!canEdit} onChange={(e) => act.run(() => api('PATCH', base, { body: { drawingUnit: e.target.value }, version: t.version }))}>
            {DRAWING_UNIT_CODES.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
          </SelectField>
        </div>
        {canEdit && <Button disabled={!sel.length} onClick={() => setDestOpen(true)}>Definir destino ({sel.length})</Button>}
        {canEdit && <Button variant="ghost" disabled={!sel.some((i) => i.wbsNodeId || i.serviceId || i.anchor)} onClick={() => setDest(sel.map((i) => i.key), null)}>Retirar destino</Button>}
        <span className="text-[12.5px] text-muted">{t.destinedCount} de {t.itemCount} item(ns) com destino. Itens sem destino não são lançados.</span>
      </div>

      <div className="overflow-x-auto border border-line bg-sheet" role="region" aria-label="Itens do levantamento">
        <table className="w-full min-w-[900px] text-left text-[13.5px]">
          <thead className="bg-paper text-[12px] text-muted"><tr>
            <th className="w-8 px-2 py-1.5"><input type="checkbox" aria-label="Selecionar todos" checked={selected.size === t.items.length && t.items.length > 0} onChange={(e) => setSelected(e.target.checked ? new Set(t.items.map((i) => i.key)) : new Set())} /></th>
            <th className="px-2 py-1.5 font-normal">Item do desenho</th><th className="px-2 py-1.5 font-normal">Medida</th><th className="px-2 py-1.5 text-right font-normal">Quantidade</th><th className="px-2 py-1.5 font-normal">Destino</th><th className="px-2 py-1.5 text-right font-normal">Lançado</th>
          </tr></thead>
          <tbody>{t.items.map((i) => {
            const m = measured.get(i.key);
            return (
              <tr key={i.key} className="border-t border-line align-top">
                <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Selecionar ${i.nome}`} checked={selected.has(i.key)} onChange={() => toggle(i.key)} /></td>
                <td className="px-2 py-1.5"><span className="font-medium">{i.nome}</span><span className="block text-[12px] text-muted">{i.detail}</span></td>
                <td className="px-2 py-1.5">{MEDIDA_LABEL[i.medida]}</td>
                <td className="px-2 py-1.5 text-right font-mono">{fmtQty(i.quantity)} {i.baseUnit}{i.medida !== 'quantidade' && <span className="block text-[11.5px] text-muted">{fmtQty(i.raw)} no desenho</span>}</td>
                <td className="px-2 py-1.5 text-[12.5px]">{i.wbsLabel || i.serviceLabel || i.anchorLabel ? (
                  <>
                    <span className="block">{i.wbsLabel ?? <span className="text-warn">sem item da EAP</span>}</span>
                    <span className="block">{i.serviceLabel ?? <span className="text-warn">sem serviço</span>}</span>
                    <span className="block text-muted">{i.anchorLabel ?? <span className="text-warn">sem local</span>}</span>
                  </>
                ) : <span className="text-muted">sem destino</span>}</td>
                <td className="px-2 py-1.5 text-right font-mono">{m ? <>{fmtQty(m.quantity)} {m.unit}<span className="block font-sans text-[11.5px] text-muted">revisão {m.revision}</span></> : '—'}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <div className="mt-6"><EntityHistory projectId={projectId} entityId={t.id} /></div>

      <SidePanel open={destOpen} title={`Destino de ${sel.length} item(ns)`} onClose={() => setDestOpen(false)}>
        {destOpen && <DestinationForm projectId={projectId} medidas={medidas} initial={sel.length === 1 ? { wbsNodeId: sel[0]!.wbsNodeId, serviceId: sel[0]!.serviceId, anchor: sel[0]!.anchor } : null}
          onDone={async (d) => { const ok = await setDest(sel.map((i) => i.key), d); if (ok) { setDestOpen(false); setSelected(new Set()); } }} busy={act.pending} error={act.error} />}
      </SidePanel>
      <SidePanel open={revOpen} title="Revisão nova do desenho" onClose={() => setRevOpen(false)}>
        {revOpen && <RevisionForm projectId={projectId} t={t} onDone={() => setRevOpen(false)} />}
      </SidePanel>
    </>
  );
}

function DestinationForm({ projectId, medidas, initial, onDone, busy, error }: { projectId: string; medidas: Set<string>; initial: Dest | null; onDone: (d: Dest) => void; busy: boolean; error: string | null }) {
  const [d, setD] = useState<Dest>(initial ?? { wbsNodeId: null, serviceId: null, anchor: null });
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const wbs = useQuery({ queryKey: ['project', projectId, 'wbs'], queryFn: () => api<WbsDto>('GET', `/projects/${projectId}/wbs`) });
  const services = useServices(projectId, { q, limit: 30 });
  const items = (wbs.data?.nodes ?? []).filter((n) => n.nodeType === 'ITEM' && n.status === 'ACTIVE');
  const shown = items.filter((n) => !filter || `${n.code} ${n.title}`.toLowerCase().includes(filter.toLowerCase()) || n.id === d.wbsNodeId).slice(0, 300);
  const node = items.find((n) => n.id === d.wbsNodeId);
  const svcList = (services.data?.items ?? []).filter((s: ServiceDto) => !s.archivedAt);
  // serviços já vinculados ao item da EAP vêm primeiro
  const linked = new Set(node?.serviceIds ?? []);
  const ordered = [...svcList].sort((a, b) => Number(linked.has(b.id)) - Number(linked.has(a.id)));
  const units = { comprimento: 'm', area: 'm²', quantidade: 'un' } as Record<string, string>;
  return (
    <div className="flex flex-col gap-3">
      {error && <Notice tone="danger">{error}</Notice>}
      {medidas.size > 1 && <Notice tone="warn">Os itens selecionados medem coisas diferentes ({[...medidas].map((m) => units[m]).join(', ')}): um mesmo serviço não serve para todos.</Notice>}
      <TextField label="Filtrar itens da EAP" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <SelectField label="Item da EAP" value={d.wbsNodeId ?? ''} onChange={(e) => setD({ ...d, wbsNodeId: e.target.value || null })}>
        <option value="">Selecione</option>
        {shown.map((n) => <option key={n.id} value={n.id}>{n.code} {n.title}</option>)}
      </SelectField>
      <TextField label="Buscar serviço" type="search" value={q} onChange={(e) => setQ(e.target.value)} hint={`Unidade compatível: ${[...medidas].map((m) => units[m]).join(' ou ')} (ou múltiplo, ex.: cm, km).`} />
      <SelectField label="Serviço" value={d.serviceId ?? ''} onChange={(e) => setD({ ...d, serviceId: e.target.value || null })}>
        <option value="">Selecione</option>
        {ordered.map((s) => <option key={s.id} value={s.id}>{linked.has(s.id) ? '★ ' : ''}{s.code} — {s.description} ({s.unitSymbol})</option>)}
      </SelectField>
      <div>
        <p className="text-[13px] font-medium text-graphite-800">Onde (local)</p>
        <AnchorPicker projectId={projectId} value={d.anchor} onChange={(a) => setD({ ...d, anchor: a })} />
      </div>
      <div><Button variant="primary" busy={busy} disabled={!d.wbsNodeId || !d.serviceId || !d.anchor} onClick={() => onDone(d)}>Aplicar destino</Button></div>
    </div>
  );
}

function RevisionForm({ projectId, t, onDone }: { projectId: string; t: TakeoffDetailDto; onDone: () => void }) {
  const [read, setRead] = useState<Awaited<ReturnType<typeof readDwgFile>> | null>(null);
  const [unit, setUnit] = useState(t.drawingUnit);
  const [preview, setPreview] = useState<TakeoffRevisionPreviewDto | null>(null);
  const act = useAction([takeoffKeys.all(projectId)]);
  const ok = read && 'file' in read ? read : null;
  const body = () => ({ drawingUnit: unit, levantamento: { fileName: ok!.fileName, arquivo: ok!.file.arquivo, impressao: ok!.file.impressao, itens: ok!.file.itens } });
  const base = `/projects/${projectId}/dwg-takeoffs/${t.id}`;
  const LABEL = { added: ['Novo', 'text-ok'], removed: ['Retirado', 'text-danger'], changed: ['Alterado', 'text-warn'] } as const;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13.5px]">No DWG Quant, abra a revisão nova do desenho, reaplique as regras (ou o modelo) e salve o levantamento. Os itens são casados pelo identificador e, sem ele, pelo nome: os casados mantêm o destino.</p>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <div className="flex flex-col gap-1">
        <label htmlFor="dwg-revision-file" className="text-[13px] font-medium text-graphite-800">Levantamento novo (.json)</label>
        <input id="dwg-revision-file" type="file" accept=".json,application/json" className="text-[13.5px]" onChange={async (e) => { const f = e.target.files?.[0]; setPreview(null); setRead(f ? await readDwgFile(f) : null); }} />
      </div>
      {read && 'error' in read && <Notice tone="danger">{read.error}</Notice>}
      <SelectField label="Unidade do desenho" value={unit} onChange={(e) => { setUnit(e.target.value as typeof unit); setPreview(null); }}>
        {DRAWING_UNIT_CODES.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
      </SelectField>
      <div><Button disabled={!ok} busy={act.pending} onClick={async () => { const r = await act.run(() => api<TakeoffRevisionPreviewDto>('POST', `${base}/revision-preview`, { body: body() })); if (r && r !== true) setPreview(r); }}>Ver diferenças</Button></div>
      {preview && (
        <section aria-label="Diferenças da revisão do desenho" className="flex flex-col gap-2 border border-line bg-sheet p-3 text-[13px]">
          {preview.sameFile && <Notice tone="info">É o mesmo arquivo de desenho (mesma impressão digital).</Notice>}
          <p><span className="text-ok">{preview.counts.added} novo(s)</span> · <span className="text-warn">{preview.counts.changed} alterado(s)</span> · <span className="text-danger">{preview.counts.removed} retirado(s)</span> · {preview.counts.unchanged} igual(is)</p>
          {preview.lostDestinations > 0 && <Notice tone="warn">{preview.lostDestinations} item(ns) retirado(s) tinham destino: os quantitativos deles serão arquivados no próximo lançamento.</Notice>}
          <ul className="flex flex-col gap-1">{preview.rows.map((r, k) => (
            <li key={k}><span className={LABEL[r.status][1]}>{LABEL[r.status][0]}</span> — {r.nome}{r.changes.map((c, j) => <span key={j} className="block pl-4 text-muted">{c.field}: <span className="font-mono line-through">{c.before}</span> → <span className="font-mono text-ink">{c.after}</span></span>)}</li>
          ))}</ul>
          <div><Button variant="primary" busy={act.pending} onClick={async () => { const r = await act.run(() => api('POST', `${base}/revision`, { body: body(), version: t.version })); if (r) onDone(); }}>Aplicar revisão</Button></div>
        </section>
      )}
    </div>
  );
}
