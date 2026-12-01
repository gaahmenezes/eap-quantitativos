import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DRAWING_UNIT_CODES } from '@eapq/contracts';
import { DwgFileError, parseDwgTakeoff, projectPermissions, type DwgTakeoffFile } from '@eapq/domain';
import { Breadcrumbs, PageHeader } from '../../app/shell';
import { useAction } from '../../components/ui/actions';
import { Button } from '../../components/ui/button';
import { EmptyState, ErrorState, Loading, Notice } from '../../components/ui/feedback';
import { SelectField, TextField } from '../../components/ui/field';
import { SidePanel } from '../../components/ui/panel';
import { api, errorMessage } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useSession } from '../auth/session';
import { useProject } from '../projects/api';
import { STATUS_TONE } from '../sheets/api';
import { TAKEOFF_STATUS_LABEL, takeoffKeys, UNIT_LABEL, useTakeoffs } from './api';

/** Lê o .json do DWG Quant no navegador (mesmo leitor do domínio que a API valida de novo). */
export async function readDwgFile(file: File): Promise<{ file: DwgTakeoffFile & { discarded: number }; fileName: string } | { error: string }> {
  if (file.size > 30 * 1024 * 1024) return { error: 'Arquivo maior que 30 MB.' };
  try { return { file: parseDwgTakeoff(await file.text()), fileName: file.name.slice(0, 200) }; } catch (e) { return { error: e instanceof DwgFileError ? e.message : 'Não foi possível ler o arquivo.' }; }
}

export function TakeoffsPage() {
  const { projectId = '' } = useParams();
  const { me } = useSession();
  const project = useProject(projectId);
  const [archived, setArchived] = useState(false);
  const list = useTakeoffs(projectId, archived);
  const [creating, setCreating] = useState(false);
  if (project.isPending || list.isPending) return <Loading />;
  if (project.isError) return <ErrorState message={errorMessage(project.error)} />;
  if (list.isError) return <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />;
  const p = project.data;
  const canEdit = projectPermissions(me!.orgRole, p.myProjectRole).has('project.content.edit') && p.status === 'ACTIVE';
  return (
    <>
      <Breadcrumbs items={[{ label: 'Empreendimentos', to: '/empreendimentos' }, { label: p.name, to: `/empreendimentos/${p.id}` }, { label: 'Levantamentos do DWG' }]} />
      <PageHeader title="Levantamentos do DWG" actions={canEdit && <Button variant="primary" onClick={() => setCreating(true)}>Importar levantamento</Button>}>
        Itens medidos no DWG Quant (comprimento, área ou contagem por seleção no desenho), salvos em “Salvar levantamento (.json)”. Cada item recebe um destino — item da EAP, serviço e local — e vira quantitativo com o desenho de origem na memória. Na revisão nova do desenho, importe o .json novo no mesmo levantamento.
      </PageHeader>
      <label className="mb-3 flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Mostrar arquivados</label>
      {list.data.length === 0 ? (
        <EmptyState title="Nenhum levantamento do DWG" action={canEdit && <Button variant="primary" onClick={() => setCreating(true)}>Importar levantamento</Button>}>No DWG Quant, salve os itens medidos com “Salvar levantamento (.json)” e importe o arquivo aqui.</EmptyState>
      ) : (
        <div className="overflow-x-auto border border-line bg-sheet">
          <table className="w-full min-w-[720px] text-left text-[13.5px]">
            <thead className="bg-paper text-[12px] text-muted"><tr><th className="px-3 py-1.5 font-normal">Levantamento</th><th className="px-3 py-1.5 font-normal">Arquivo</th><th className="px-3 py-1.5 text-right font-normal">Itens</th><th className="px-3 py-1.5 text-right font-normal">Com destino</th><th className="px-3 py-1.5 font-normal">Situação</th><th className="px-3 py-1.5 font-normal">Atualizado</th></tr></thead>
            <tbody>{list.data.map((t) => (
              <tr key={t.id} className={`border-t border-line ${t.archivedAt ? 'text-graphite-400' : ''}`}>
                <td className="px-3 py-2"><Link className="font-medium text-cyan-ink hover:underline" to={`/empreendimentos/${p.id}/desenhos/${t.id}`}>{t.title}</Link></td>
                <td className="px-3 py-2 text-[12.5px]">{t.fileName}<span className="block text-muted">desenho em {t.drawingUnit}</span></td>
                <td className="px-3 py-2 text-right font-mono">{t.itemCount}</td>
                <td className="px-3 py-2 text-right font-mono">{t.destinedCount}</td>
                <td className="px-3 py-2">{t.archivedAt ? 'arquivado' : <span className={`rounded-md px-1.5 py-0.5 text-[12px] ${STATUS_TONE[t.status]}`}>{TAKEOFF_STATUS_LABEL[t.status]}</span>}
                  {t.measurementCount > 0 && <span className="block text-[12px] text-muted">{t.measurementCount} quantitativo(s)</span>}</td>
                <td className="px-3 py-2 text-[12.5px] text-muted">{fmtDateTime(t.updatedAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <SidePanel open={creating} title="Importar levantamento do DWG" onClose={() => setCreating(false)}>
        {creating && <NewTakeoff projectId={p.id} />}
      </SidePanel>
    </>
  );
}

function NewTakeoff({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const [read, setRead] = useState<Awaited<ReturnType<typeof readDwgFile>> | null>(null);
  const [title, setTitle] = useState('');
  const [unit, setUnit] = useState<(typeof DRAWING_UNIT_CODES)[number]>('mm');
  const act = useAction([takeoffKeys.all(projectId)]);
  const ok = read && 'file' in read ? read : null;
  return (
    <form className="flex flex-col gap-4" onSubmit={async (e) => {
      e.preventDefault();
      if (!ok) return;
      const r = await act.run(() => api<{ id: string }>('POST', `/projects/${projectId}/dwg-takeoffs`, { body: { title, drawingUnit: unit, levantamento: { fileName: ok.fileName, arquivo: ok.file.arquivo, impressao: ok.file.impressao, itens: ok.file.itens } } }));
      if (r && r !== true) navigate(`/empreendimentos/${projectId}/desenhos/${r.id}`);
    }}>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <div className="flex flex-col gap-1">
        <label htmlFor="dwg-file" className="text-[13px] font-medium text-graphite-800">Levantamento do DWG Quant (.json)</label>
        <input id="dwg-file" type="file" accept=".json,application/json" className="text-[13.5px]" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) { setRead(null); return; }
          const r = await readDwgFile(f);
          setRead(r);
          if ('file' in r && !title) setTitle((r.file.arquivo ?? f.name).replace(/\.(dwg|dxf|json)$/i, '').replace(/ - levantamento$/i, '').slice(0, 160));
        }} />
      </div>
      {read && 'error' in read && <Notice tone="danger">{read.error}</Notice>}
      {ok && (
        <Notice tone="info">
          <p><strong>{ok.file.itens.length}</strong> item(ns) do desenho <strong>{ok.file.arquivo ?? '(sem nome)'}</strong>{ok.file.discarded > 0 && <span className="text-warn"> · {ok.file.discarded} item(ns) inválido(s) ignorado(s)</span>}.</p>
          <ul className="mt-1 list-disc pl-5 text-[12.5px]">{ok.file.itens.slice(0, 6).map((i) => <li key={i.id}>{i.nome} — {i.medida}</li>)}{ok.file.itens.length > 6 && <li>…</li>}</ul>
        </Notice>
      )}
      <TextField label="Título" required value={title} onChange={(e) => setTitle(e.target.value)} />
      <SelectField label="Unidade do desenho" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}
        hint="O DWG Quant guarda as medidas na unidade em que o desenho foi feito (projetos de arquitetura costumam estar em mm ou cm; urbanismo e topografia, em m).">
        {DRAWING_UNIT_CODES.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
      </SelectField>
      <div><Button type="submit" variant="primary" disabled={!ok || !title.trim()} busy={act.pending}>Importar</Button></div>
    </form>
  );
}
