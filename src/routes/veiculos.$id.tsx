import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { PlateStatusBadge } from "@/components/PlateStatusBadge";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, Car, FileText, Clock, Loader2, Save, Video, Copy, Check, ExternalLink, Printer, Upload } from "lucide-react";
import { getVeiculo, getHistorico, updateVeiculo, addHistorico, type Veiculo, type HistoricoItem } from "@/lib/db";
import { PLATE_STATUS_LABELS, resolvePlateStatus, type PlateStatus } from "@/lib/plate-status";
import { supabase } from "@/lib/supabase";

const PHOTO_BUCKET = "fotos-veiculos";
const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
// Link do vídeo precisa durar para sempre (vai impresso no laudo / QR Code).
const VIDEO_LINK_TTL_SECONDS = 60 * 60 * 24 * 365 * 10;

function buildQrUrl(value: string) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&data=${encodeURIComponent(value)}`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

export const Route = createFileRoute("/veiculos/$id")({
  component: VeiculoDetailPage,
  head: () => ({ meta: [{ title: "Detalhe do Veículo — Pátio Legal" }] }),
});

function VeiculoDetailPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [veiculo, setVeiculo] = useState<Veiculo | null>(null);
  const [historico, setHistorico] = useState<HistoricoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newStatus, setNewStatus] = useState("");
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Partial<Veiculo>>({});
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoNotice, setVideoNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [copiedVideoId, setCopiedVideoId] = useState<string | null>(null);

  const videos = historico.filter((h) => h.tipo === "video" && h.detalhe?.startsWith("http"));

  const handleVideoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      setVideoNotice({ type: "error", text: "Selecione um arquivo de vídeo (MP4, MOV, WEBM)." });
      return;
    }
    if (file.size > VIDEO_MAX_BYTES) {
      setVideoNotice({ type: "error", text: `O vídeo tem ${(file.size / 1024 / 1024).toFixed(0)} MB. O limite é 500 MB.` });
      return;
    }
    setVideoUploading(true);
    setVideoNotice(null);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "video.mp4";
      const storagePath = `${id}/video_${Date.now()}_${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .upload(storagePath, file, { upsert: false, contentType: file.type || "video/mp4" });
      if (uploadError) throw uploadError;
      const { data: signed, error: signError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrl(storagePath, VIDEO_LINK_TTL_SECONDS);
      if (signError || !signed?.signedUrl) throw signError ?? new Error("Não foi possível gerar o link do vídeo.");
      const { data: { user } } = await supabase.auth.getUser();
      await addHistorico({
        veiculo_id: id,
        tipo: "video",
        titulo: `Vídeo anexado: ${file.name}`,
        detalhe: signed.signedUrl,
        usuario_nome: user?.email ?? "Sistema",
      });
      setHistorico(await getHistorico(id));
      setVideoNotice({ type: "success", text: "Vídeo enviado. O link já está pronto para copiar ou imprimir." });
    } catch (err: any) {
      console.error(err);
      setVideoNotice({ type: "error", text: err?.message ?? "Não foi possível enviar o vídeo." });
    } finally {
      setVideoUploading(false);
    }
  };

  const copyVideoLink = async (videoId: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copie o link do vídeo:", url);
    }
    setCopiedVideoId(videoId);
    setTimeout(() => setCopiedVideoId(null), 2000);
  };

  const printVideoLink = (url: string, titulo: string) => {
    if (!veiculo) return;
    const win = window.open("", "_blank", "width=720,height=860");
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Vídeo ${escapeHtml(veiculo.placa)}</title>
      <style>body{font-family:Arial,sans-serif;padding:32px;color:#111}h1{font-size:20px;margin:0 0 4px}p{margin:4px 0;font-size:13px}
      .qr{margin:24px 0}.link{word-break:break-all;font-size:11px;color:#333;border:1px solid #ccc;padding:8px;border-radius:6px}</style></head>
      <body><h1>Vídeo do veículo ${escapeHtml(veiculo.placa)}</h1>
      <p>${escapeHtml(veiculo.marca_modelo)}${veiculo.chassi ? ` • Chassi ${escapeHtml(veiculo.chassi)}` : ""}</p>
      ${veiculo.processo ? `<p>Processo: ${escapeHtml(veiculo.processo)}</p>` : ""}
      <p>${escapeHtml(titulo)}</p>
      <div class="qr"><img src="${buildQrUrl(url)}" width="220" height="220" alt="QR Code do vídeo"/></div>
      <p>Aponte a câmera do celular para o QR Code ou acesse o link:</p>
      <p class="link">${escapeHtml(url)}</p>
      <script>window.onload=function(){setTimeout(function(){window.print()},400)}<\/script></body></html>`);
    win.document.close();
  };

  useEffect(() => {
    Promise.all([getVeiculo(id), getHistorico(id)])
      .then(([v, h]) => { setVeiculo(v); setNewStatus(v.status); setDraft(v); setHistorico(h); })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id]);

  const handleSaveStatus = async () => {
    if (!veiculo || newStatus === veiculo.status) return;
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const updated = await updateVeiculo(id, { status: newStatus as any });
      await addHistorico({
        veiculo_id: id,
        tipo: "sistema",
        titulo: `Status alterado para "${newStatus}"`,
        detalhe: `Anterior: ${veiculo.status}`,
        usuario_nome: user?.email ?? "Sistema",
      });
      setVeiculo(updated);
      const h = await getHistorico(id);
      setHistorico(h);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const updateDraft = <K extends keyof Veiculo>(key: K, value: Veiculo[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const handleSaveDetails = async () => {
    if (!veiculo) return;
    setSaving(true);
    try {
      const updates: Partial<Veiculo> = {
        placa: draft.placa?.trim() || veiculo.placa,
        placa_oficial: draft.placa_oficial?.trim() || undefined,
        chassi: draft.chassi?.trim() || undefined,
        marca_modelo: draft.marca_modelo?.trim() || veiculo.marca_modelo,
        ano: draft.ano?.trim() || undefined,
        cor: draft.cor?.trim() || undefined,
        tipo: (draft.tipo ?? veiculo.tipo) as Veiculo["tipo"],
        situacao: (draft.situacao ?? veiculo.situacao) as Veiculo["situacao"],
        status: (draft.status ?? veiculo.status) as Veiculo["status"],
        status_placa: (draft.status_placa ?? veiculo.status_placa) as PlateStatus | undefined,
        marca_modelo_consulta: draft.marca_modelo_consulta?.trim() || undefined,
        ano_consulta: draft.ano_consulta?.trim() || undefined,
        cor_consulta: draft.cor_consulta?.trim() || undefined,
        tipo_consulta: draft.tipo_consulta?.trim() || undefined,
        delegacia_nome: draft.delegacia_nome?.trim() || undefined,
        processo: draft.processo?.trim() || undefined,
        setor: draft.setor?.trim() || undefined,
        local_vaga: draft.local_vaga?.trim() || undefined,
        observacoes: draft.observacoes?.trim() || undefined,
      };
      const updated = await updateVeiculo(id, updates);
      if (updated.status !== veiculo.status || updated.placa !== veiculo.placa) {
        const { data: { user } } = await supabase.auth.getUser();
        await addHistorico({
          veiculo_id: id,
          tipo: "sistema",
          titulo: "Cadastro do veículo atualizado",
          detalhe: `Placa: ${veiculo.placa} → ${updated.placa}; status: ${veiculo.status} → ${updated.status}`,
          usuario_nome: user?.email ?? "Sistema",
        });
        setHistorico(await getHistorico(id));
      }
      setVeiculo(updated);
      setDraft(updated);
      setNewStatus(updated.status);
      setEditing(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32 gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <span>Carregando veículo…</span>
      </div>
    );
  }

  if (!veiculo) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-4 text-muted-foreground">
        <Car className="h-16 w-16 opacity-30" />
        <p className="font-medium text-lg">Veículo não encontrado</p>
        <Button variant="outline" onClick={() => navigate({ to: "/veiculos", search: { status: "todos", q: "", openNew: false } })}>
          <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
        </Button>
      </div>
    );
  }

  const plateStatus = resolvePlateStatus(veiculo);
  const hasOfficialLookup = !!(veiculo.marca_modelo_consulta || veiculo.ano_consulta || veiculo.cor_consulta || veiculo.tipo_consulta);

  return (
    <>
      <div className="flex items-center gap-3 mb-2">
        <Button variant="ghost" size="sm" onClick={() => navigate({ to: "/veiculos", search: { status: "todos", q: "", openNew: false } })} className="gap-2 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Veículos
        </Button>
      </div>

      <PageHeader
        eyebrow={`Placa ostentada ${veiculo.placa}`}
        title={veiculo.marca_modelo}
        description={[veiculo.ano, veiculo.cor, veiculo.delegacia_nome].filter(Boolean).join(" • ")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PlateStatusBadge status={plateStatus} />
            <StatusBadge status={veiculo.status as any} />
          </div>
        }
      />

      <Tabs defaultValue="dados">
        <TabsList className="bg-muted/40 border border-border">
          <TabsTrigger value="dados" className="gap-2 data-[state=active]:bg-gradient-gold data-[state=active]:text-primary-foreground">
            <Car className="h-4 w-4" /> Dados
          </TabsTrigger>
          <TabsTrigger value="processo" className="gap-2 data-[state=active]:bg-gradient-gold data-[state=active]:text-primary-foreground">
            <FileText className="h-4 w-4" /> Processo
          </TabsTrigger>
          <TabsTrigger value="videos" className="gap-2 data-[state=active]:bg-gradient-gold data-[state=active]:text-primary-foreground">
            <Video className="h-4 w-4" /> Vídeos{videos.length ? ` (${videos.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="historico" className="gap-2 data-[state=active]:bg-gradient-gold data-[state=active]:text-primary-foreground">
            <Clock className="h-4 w-4" /> Histórico
          </TabsTrigger>
        </TabsList>

        <TabsContent value="dados" className="mt-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-gradient-card border border-border p-6 shadow-elegant space-y-4">
              <h3 className="font-semibold text-lg">Identificação</h3>
              {plateStatus !== 'regular' && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  Cadastro com placa ostentada divergente da referência oficial. Mantenha o veículo em análise até concluir a validação física e documental.
                </div>
              )}
              <div className="grid grid-cols-2 gap-4 text-sm">
                {[
                  { l: "Placa ostentada", v: veiculo.placa, mono: true },
                  { l: "Placa oficial / real", v: veiculo.placa_oficial ?? veiculo.placa ?? "—", mono: true },
                  { l: "Status da placa", v: plateStatus.replace(/_/g, ' ') },
                  { l: "Chassi", v: veiculo.chassi ?? "—", mono: true },
                  { l: "Marca / Modelo", v: veiculo.marca_modelo },
                  { l: "Ano", v: veiculo.ano ?? "—" },
                  { l: "Cor", v: veiculo.cor ?? "—" },
                  { l: "Tipo", v: veiculo.tipo },
                  { l: "Situação", v: veiculo.situacao },
                  { l: "Vaga", v: veiculo.local_vaga ?? "—", mono: true },
                ].map(f => (
                  <div key={f.l}>
                    <p className="text-xs text-muted-foreground mb-0.5">{f.l}</p>
                    <p className={`font-medium ${f.mono ? "font-mono" : ""}`}>{f.v}</p>
                  </div>
                ))}
              </div>
              {hasOfficialLookup && (
                <div className="rounded-xl border border-border bg-muted/20 p-4">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground mb-2">Referência oficial da consulta</p>
                  <div className="grid sm:grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Marca / Modelo oficial</p>
                      <p className="font-medium">{veiculo.marca_modelo_consulta ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Ano oficial</p>
                      <p className="font-medium">{veiculo.ano_consulta ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Cor oficial</p>
                      <p className="font-medium">{veiculo.cor_consulta ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Tipo oficial</p>
                      <p className="font-medium">{veiculo.tipo_consulta ?? '—'}</p>
                    </div>
                  </div>
                </div>
              )}
              {veiculo.observacoes && (
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Observações</p>
                  <p className="text-sm text-muted-foreground">{veiculo.observacoes}</p>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-gradient-card border border-border p-6 shadow-elegant space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold text-lg">Cadastro completo</h3>
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditing((value) => !value); setDraft(veiculo); }}>
                  {editing ? "Cancelar" : "Editar cadastro"}
                </Button>
              </div>
              {editing ? (
                <div className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1"><Label>Placa ostentada</Label><Input value={draft.placa ?? ""} onChange={(event) => updateDraft("placa", event.target.value.toUpperCase())} /></div>
                    <div className="space-y-1"><Label>Placa oficial / real</Label><Input value={draft.placa_oficial ?? ""} onChange={(event) => updateDraft("placa_oficial", event.target.value.toUpperCase())} /></div>
                    <div className="space-y-1"><Label>Chassi</Label><Input value={draft.chassi ?? ""} onChange={(event) => updateDraft("chassi", event.target.value.toUpperCase())} /></div>
                    <div className="space-y-1"><Label>Marca / Modelo</Label><Input value={draft.marca_modelo ?? ""} onChange={(event) => updateDraft("marca_modelo", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Ano</Label><Input value={draft.ano ?? ""} onChange={(event) => updateDraft("ano", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Cor</Label><Input value={draft.cor ?? ""} onChange={(event) => updateDraft("cor", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Tipo</Label><Select value={draft.tipo ?? veiculo.tipo} onValueChange={(value) => updateDraft("tipo", value as Veiculo["tipo"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="automovel">Automóvel</SelectItem><SelectItem value="motocicleta">Motocicleta</SelectItem><SelectItem value="caminhao">Caminhão</SelectItem><SelectItem value="van_utilitario">Van / Utilitário</SelectItem><SelectItem value="onibus">Ônibus</SelectItem><SelectItem value="outro">Outro</SelectItem></SelectContent></Select></div>
                    <div className="space-y-1"><Label>Situação</Label><Select value={draft.situacao ?? veiculo.situacao} onValueChange={(value) => updateDraft("situacao", value as Veiculo["situacao"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="integro">Íntegro</SelectItem><SelectItem value="sinistrado">Sinistrado</SelectItem><SelectItem value="queimado">Queimado</SelectItem><SelectItem value="sucata">Sucata</SelectItem><SelectItem value="descaracterizado">Descaracterizado</SelectItem></SelectContent></Select></div>
                    <div className="space-y-1"><Label>Status</Label><Select value={draft.status ?? veiculo.status} onValueChange={(value) => updateDraft("status", value as Veiculo["status"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="no_patio">No pátio</SelectItem><SelectItem value="em_analise">Em análise</SelectItem><SelectItem value="destruido">Destruído</SelectItem><SelectItem value="restituido">Restituído</SelectItem><SelectItem value="leilao">Leilão</SelectItem><SelectItem value="doacao">Destinação</SelectItem><SelectItem value="aguardando">Aguardando</SelectItem></SelectContent></Select></div>
                    <div className="space-y-1"><Label>Status da placa</Label><Select value={draft.status_placa ?? "regular"} onValueChange={(value) => updateDraft("status_placa", value as PlateStatus)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PLATE_STATUS_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
                    <div className="space-y-1"><Label>Delegacia de origem</Label><Input value={draft.delegacia_nome ?? ""} onChange={(event) => updateDraft("delegacia_nome", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Processo / Inquérito</Label><Input value={draft.processo ?? ""} onChange={(event) => updateDraft("processo", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Setor</Label><Input value={draft.setor ?? ""} onChange={(event) => updateDraft("setor", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Vaga / localização</Label><Input value={draft.local_vaga ?? ""} onChange={(event) => updateDraft("local_vaga", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Marca / Modelo oficial</Label><Input value={draft.marca_modelo_consulta ?? ""} onChange={(event) => updateDraft("marca_modelo_consulta", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Ano oficial</Label><Input value={draft.ano_consulta ?? ""} onChange={(event) => updateDraft("ano_consulta", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Cor oficial</Label><Input value={draft.cor_consulta ?? ""} onChange={(event) => updateDraft("cor_consulta", event.target.value)} /></div>
                    <div className="space-y-1"><Label>Tipo oficial</Label><Input value={draft.tipo_consulta ?? ""} onChange={(event) => updateDraft("tipo_consulta", event.target.value)} /></div>
                  </div>
                  <div className="space-y-1"><Label>Observações</Label><Textarea rows={3} value={draft.observacoes ?? ""} onChange={(event) => updateDraft("observacoes", event.target.value)} /></div>
                  <Button type="button" onClick={() => void handleSaveDetails()} disabled={saving} className="w-full gap-2 bg-gradient-gold text-primary-foreground hover:opacity-90 shadow-gold">
                    {saving ? <><Loader2 className="h-4 w-4 animate-spin" /> Salvando…</> : <><Save className="h-4 w-4" /> Salvar cadastro completo</>}
                  </Button>
                </div>
              ) : (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Status atual</Label>
                  <Select value={newStatus} onValueChange={setNewStatus}>
                    <SelectTrigger className="bg-muted/40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="no_patio">No pátio</SelectItem>
                      <SelectItem value="em_analise">Em análise</SelectItem>
                      <SelectItem value="destruido">Destruído</SelectItem>
                      <SelectItem value="restituido">Restituído</SelectItem>
                      <SelectItem value="leilao">Leilão</SelectItem>
                      <SelectItem value="doacao">Destinação</SelectItem>
                      <SelectItem value="aguardando">Aguardando</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={handleSaveStatus}
                  disabled={saving || newStatus === veiculo.status}
                  className="w-full gap-2 bg-gradient-gold text-primary-foreground hover:opacity-90 shadow-gold"
                >
                  {saving ? <><Loader2 className="h-4 w-4 animate-spin" /> Salvando…</> :
                   saved ? "✓ Salvo!" :
                   <><Save className="h-4 w-4" /> Salvar alteração</>}
                </Button>
              </div>
              )}
              <div className="pt-4 border-t border-border space-y-2 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Entrada no sistema</p>
                  <p className="font-medium">{new Date(veiculo.created_at).toLocaleString('pt-BR')}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Última atualização</p>
                  <p className="font-medium">{new Date(veiculo.updated_at).toLocaleString('pt-BR')}</p>
                </div>
              </div>
            </div>
          </div>
          {veiculo.informacoes_complementares && veiculo.informacoes_complementares.length > 0 && (
            <div className="mt-4 rounded-xl bg-gradient-card border border-border p-6 shadow-elegant space-y-3">
              <h3 className="font-semibold text-lg">Informações complementares</h3>
              <p className="text-xs text-muted-foreground">Dados retornados pela consulta da placa no cadastro. Confirme sempre junto ao Detran.</p>
              <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-sm">
                {veiculo.informacoes_complementares.map((item) => (
                  <div key={item.label}>
                    <dt className="text-xs text-muted-foreground">{item.label}</dt>
                    <dd className="font-mono font-semibold break-all">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </TabsContent>

        <TabsContent value="processo" className="mt-4">
          <div className="rounded-xl bg-gradient-card border border-border p-6 shadow-elegant space-y-4">
            <h3 className="font-semibold text-lg">Informações processuais</h3>
            <div className="grid sm:grid-cols-2 gap-6 text-sm">
              <div>
                <p className="text-xs text-muted-foreground mb-1">Número do processo</p>
                <p className="font-mono font-bold text-gold text-base">{veiculo.processo ?? "—"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Delegacia de origem</p>
                <p className="font-semibold">{veiculo.delegacia_nome ?? "—"}</p>
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="videos" className="mt-4">
          <div className="rounded-xl bg-gradient-card border border-border p-6 shadow-elegant space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-lg">Vídeos do veículo</h3>
                <p className="text-xs text-muted-foreground">Envie o vídeo (ex.: da destruição) e o sistema gera um link para copiar, abrir ou imprimir com QR Code.</p>
              </div>
              <input ref={videoInputRef} type="file" accept="video/*" className="hidden" onChange={(e) => void handleVideoFile(e)} />
              <Button onClick={() => videoInputRef.current?.click()} disabled={videoUploading} className="gap-2 bg-gradient-gold text-primary-foreground hover:opacity-90">
                {videoUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {videoUploading ? "Enviando vídeo…" : "Adicionar vídeo"}
              </Button>
            </div>
            {videoUploading && (
              <p className="text-xs text-muted-foreground">Enviando… vídeos grandes podem levar alguns minutos, não feche a página.</p>
            )}
            {videoNotice && (
              <div className={`rounded-lg border p-3 text-sm ${videoNotice.type === "success" ? "bg-success/10 border-success/30 text-success" : "bg-destructive/10 border-destructive/30 text-destructive"}`}>
                {videoNotice.text}
              </div>
            )}
            {videos.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-2 text-muted-foreground">
                <Video className="h-12 w-12 opacity-30" />
                <p className="font-medium">Nenhum vídeo anexado</p>
              </div>
            ) : (
              <ul className="space-y-3">
                {videos.map((v) => (
                  <li key={v.id} className="rounded-lg border border-border bg-muted/20 p-4 flex flex-col sm:flex-row gap-4">
                    <img src={buildQrUrl(v.detalhe!)} alt="QR Code do vídeo" className="h-24 w-24 rounded bg-white p-1 shrink-0" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="font-semibold text-sm">{v.titulo}</p>
                      <p className="text-xs text-muted-foreground">{new Date(v.created_at).toLocaleString("pt-BR")}{v.usuario_nome ? ` • ${v.usuario_nome}` : ""}</p>
                      <Input readOnly value={v.detalhe} onFocus={(e) => e.currentTarget.select()} className="bg-muted/40 font-mono text-xs" />
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="gap-2" onClick={() => void copyVideoLink(v.id, v.detalhe!)}>
                          {copiedVideoId === v.id ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                          {copiedVideoId === v.id ? "Copiado" : "Copiar link"}
                        </Button>
                        <Button size="sm" variant="outline" className="gap-2" asChild>
                          <a href={v.detalhe} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Abrir</a>
                        </Button>
                        <Button size="sm" variant="outline" className="gap-2" onClick={() => printVideoLink(v.detalhe!, v.titulo)}>
                          <Printer className="h-4 w-4" /> Imprimir QR Code
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>

        <TabsContent value="historico" className="mt-4">
          <div className="rounded-xl bg-gradient-card border border-border shadow-elegant overflow-hidden">
            <div className="p-5 border-b border-border">
              <h3 className="font-semibold text-lg">Histórico de eventos</h3>
              <p className="text-xs text-muted-foreground">{historico.length} registro(s)</p>
            </div>
            {historico.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-2 text-muted-foreground">
                <Clock className="h-12 w-12 opacity-30" />
                <p className="font-medium">Nenhum evento registrado</p>
              </div>
            ) : (
              <ol className="relative border-l border-gold/30 ml-8 my-6 space-y-6 mr-6">
                {historico.map((h) => (
                  <li key={h.id} className="ml-5">
                    <span className="absolute -left-1.75 h-3 w-3 rounded-full bg-gold border-2 border-sidebar" />
                    <p className="text-xs text-muted-foreground">{new Date(h.created_at).toLocaleString('pt-BR')}</p>
                    <p className="font-semibold text-sm">{h.titulo}</p>
                    {h.detalhe && (h.tipo === "video" && h.detalhe.startsWith("http")
                      ? <a href={h.detalhe} target="_blank" rel="noreferrer" className="text-xs text-gold underline">Abrir vídeo</a>
                      : <p className="text-xs text-muted-foreground">{h.detalhe}</p>)}
                    {h.usuario_nome && <p className="text-xs text-muted-foreground">Por: {h.usuario_nome}</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}
