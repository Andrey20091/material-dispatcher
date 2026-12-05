import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileUp, LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RequestQueue } from "@/components/request-queue";
import { RequestDetails } from "@/components/request-details";
import { Journal } from "@/components/journal";
import { Warehouse } from "@/components/warehouse";
import { changeReservation, downloadWorkspace, fetchWorkspace, importWorkspace } from "@/lib/workspace-api";

function currentSelection(workspace, previousId) {
  const requests = workspace.reservation?.requests ?? [];
  if (requests.some(({ id }) => id === previousId)) return previousId;
  return requests.find(({ status }) => status === "waiting")?.id ?? requests[0]?.id ?? null;
}

export function App() {
  const fileInput = useRef(null);
  const detailRegion = useRef(null);
  const warehouseJump = useRef(false);
  const [workspace, setWorkspace] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [connecting, setConnecting] = useState(true);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null);
  const [highlighted, setHighlighted] = useState([]);
  const reservation = workspace?.reservation;
  const loading = connecting || pending !== null;
  const selected = reservation?.requests.find(({ id }) => id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    fetchWorkspace(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setWorkspace(next);
      setSelectedId((previous) => currentSelection(next, previous));
      setNotice(null);
    }).catch((error) => {
      if (!controller.signal.aborted) setNotice({ error: true, message: error.message });
    }).finally(() => {
      if (!controller.signal.aborted) setConnecting(false);
    });
    return () => controller.abort();
  }, [connectionAttempt]);

  const applyWorkspace = useCallback((next, previousSelection = true) => {
    setWorkspace(next);
    setSelectedId((id) => currentSelection(next, previousSelection ? id : null));
  }, []);

  const syncWorkspace = useCallback((next, previewRequestId) => {
    applyWorkspace(next);
    setHighlighted([]);
    if (previewRequestId !== undefined && !next.reservation?.requests.some(({ id, status }) => id === previewRequestId && status === "reserved")) {
      setNotice({ error: true, toast: true, message: "Данные обновились. У заявки больше нет действующего резерва." });
    }
  }, [applyWorkspace]);

  function reportFailure(error, toast = false) {
    if (error.workspace) syncWorkspace(error.workspace);
    setNotice({ error: true, toast, message: error.message });
  }

  useEffect(() => {
    if (!notice?.toast) return;
    const timer = window.setTimeout(() => setNotice(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const focusRequest = useCallback(() => {
    const heading = detailRegion.current?.querySelector("#request-title");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "start" });
  }, []);

  useEffect(() => {
    if (!warehouseJump.current) return;
    warehouseJump.current = false;
    focusRequest();
  }, [selectedId, focusRequest]);

  function handleWarehouseSelection(id) {
    if (id === selectedId) {
      focusRequest();
      return;
    }
    warehouseJump.current = true;
    setSelectedId(id);
  }

  async function handleImport(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !workspace || loading) return;

    setPending("import");
    setNotice(null);
    try {
      const { workspace: next } = await importWorkspace(file, workspace.revision);
      applyWorkspace(next, false);
      setHighlighted([]);
      setNotice({ announceOnly: true, message: "Данные загружены." });
    } catch (error) {
      reportFailure(error);
    } finally {
      setPending(null);
    }
  }

  function handleSelect(id, event) {
    setSelectedId(id);
    if (event.detail > 0 && window.matchMedia("(width < 64rem)").matches) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detailRegion.current?.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "start" });
    }
  }

  async function handleAction(action, id, expectedRevision = workspace.revision) {
    if (loading) return { ok: false, message: "Дождитесь завершения текущей операции." };
    setPending(action);
    setNotice(null);
    try {
      const { workspace: next, newlyReserved } = await changeReservation(action, id, expectedRevision);
      applyWorkspace(next);
      setHighlighted(newlyReserved);
      const namedRecipients = newlyReserved.slice(0, 3).join(", ");
      const otherRecipients = newlyReserved.length > 3 ? " и ещё " + (newlyReserved.length - 3) : "";
      const transferred = newlyReserved.length > 0
        ? " Новый резерв — " + namedRecipients + otherRecipients + "."
        : " Материалы возвращены на склад.";
      setNotice({ toast: true, message: action === "issue"
        ? "Материалы по заявке " + id + " выданы."
        : "Резерв " + id + " отменён." + transferred });
      return { ok: true };
    } catch (error) {
      reportFailure(error, true);
      return { ok: false, changed: error.workspace && error.workspace.revision !== expectedRevision, message: error.message };
    } finally {
      setPending(null);
    }
  }

  async function handleDownload() {
    setPending("export");
    try {
      const data = await downloadWorkspace(workspace.revision);
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "результат-резервирования.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      reportFailure(error);
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">К содержанию</a>
      <header className="app-header">
        <h1>Резерв материалов</h1>
        <div className="app-actions">
          <input ref={fileInput} type="file" accept=".json,application/json" onChange={handleImport} hidden />
          <Button type="button" onClick={() => fileInput.current?.click()} disabled={!workspace || loading}>
            {pending === "import" ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Upload aria-hidden="true" />}
            {pending === "import" ? "Загружаем…" : "Загрузить JSON"}
          </Button>
          <Button type="button" variant="outline" disabled={!reservation || loading} onClick={handleDownload}>
            <Download aria-hidden="true" /> Скачать JSON
          </Button>
          <Journal entries={workspace?.journal ?? []} disabled={!reservation} />
        </div>
      </header>
      <main id="main" tabIndex={-1} aria-busy={loading} className={reservation ? "workspace" : "empty-workspace"}>
        {reservation && (
          <RequestQueue requests={reservation.requests} selectedId={selectedId} highlighted={highlighted} onSelect={handleSelect} />
        )}
        <div className={reservation ? "workspace-main" : "empty-main"}>
          <div className="notice-region" aria-live="polite" aria-atomic="true">
            {notice && (
              <p className={notice.announceOnly ? "sr-only" : notice.toast ? "notice notice-toast" : "notice"} data-error={Boolean(notice.error)}>
                {notice.error ? <AlertCircle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
                <span>{notice.message}</span>
              </p>
            )}
          </div>
          {reservation ? (
            <div className="workspace-content" id="request-details" ref={detailRegion}>
              {selected && (
                <RequestDetails
                  key={selected.id}
                  request={selected}
                  freeStock={reservation.freeStock}
                  revision={workspace.revision}
                  loading={loading}
                  onAction={handleAction}
                  onSyncWorkspace={syncWorkspace}
                />
              )}
              <Warehouse reservation={reservation} onSelectRequest={handleWarehouseSelection} />
            </div>
          ) : (
            <section aria-labelledby="empty-title" className="empty-panel">
              <div className="empty-icon">
                {connecting ? <LoaderCircle size={24} aria-hidden="true" className="motion-safe:animate-spin" /> : <FileUp size={24} aria-hidden="true" />}
              </div>
              <h2 id="empty-title">{workspace ? "Загрузите заявки и остатки" : connecting ? "Подключаемся к серверу…" : "Не удалось открыть рабочее место"}</h2>
              {workspace && <p>Выберите JSON-файл, чтобы распределить материалы и увидеть, какие заявки готовы к выезду.</p>}
              {!workspace && !connecting && (
                <Button type="button" variant="outline" className="mt-4" onClick={() => {
                  setNotice(null);
                  setConnecting(true);
                  setConnectionAttempt((attempt) => attempt + 1);
                }}>
                  Повторить подключение
                </Button>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
