import { useEffect, useState } from "react";
import { LoaderCircle, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatQuantity } from "@/lib/format";
import { previewCancellation } from "@/lib/workspace-api";

function Forecast({ projection }) {
  const released = Object.entries(projection.released);

  return (
    <div className="forecast-body">
      <section>
        <h3>Вернётся на склад</h3>
        {released.length ? (
          <dl className="forecast-materials">
            {released.map(([code, quantity]) => (
              <div key={code}><dt>{code}</dt><dd>{formatQuantity(quantity)}</dd></div>
            ))}
          </dl>
        ) : <p>В этом резерве нет материалов.</p>}
      </section>
      <section className="forecast-recipient">
        <h3>Получат резерв</h3>
        {projection.newlyReserved.length ? (
          <ul className="forecast-requests">
            {projection.newlyReserved.map((id) => <li key={id}>{id}</li>)}
          </ul>
        ) : <p>Новых резервов не будет.</p>}
      </section>
      {projection.stockChanges.length > 0 && (
        <section>
          <h3 id="forecast-stock">Свободные остатки</h3>
          <div className="data-grid forecast-grid">
            <Table aria-labelledby="forecast-stock">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Материал</TableHead>
                  <TableHead scope="col">Сейчас</TableHead>
                  <TableHead scope="col">После</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projection.stockChanges.map(({ code, before, after }) => (
                  <TableRow key={code}>
                    <th scope="row">{code}</th>
                    <TableCell>{formatQuantity(before)}</TableCell>
                    <TableCell className="font-semibold">{formatQuantity(after)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
    </div>
  );
}

export function CancellationPreview({ requestId, revision, disabled, onSyncWorkspace, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [changed, setChanged] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const projection = result?.revision === revision ? result : null;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    previewCancellation(requestId, revision, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    }).catch((failure) => {
      if (controller.signal.aborted) return;
      if (failure.workspace && failure.workspace.revision !== revision) {
        setChanged(true);
        onSyncWorkspace(failure.workspace, requestId);
        return;
      }
      setError(failure.message);
    });
    return () => controller.abort();
  }, [open, requestId, revision, attempt, onSyncWorkspace]);

  function setDialogOpen(next) {
    if (confirming) return;
    setOpen(next);
    if (next) {
      setError(null);
      setResult(null);
      setChanged(false);
    }
  }

  function retry() {
    setResult(null);
    setError(null);
    setAttempt((value) => value + 1);
  }

  async function confirm() {
    if (!projection || error || confirming) return;
    setConfirming(true);
    const outcome = await onConfirm(projection.revision);
    setConfirming(false);
    if (outcome.ok) setOpen(false);
    else if (outcome.changed) setChanged(true);
    else setError(outcome.message);
  }

  return (
    <AlertDialog open={open} onOpenChange={setDialogOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="cancel-reserve" disabled={disabled}>
          <Undo2 aria-hidden="true" /> Отменить резерв
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="forecast-dialog motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">Отменить резерв по заявке {requestId}?</AlertDialogTitle>
          <AlertDialogDescription>Посмотрите, как изменятся резервы и свободные остатки после отмены.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="forecast-scroll">
          {changed && <p className="forecast-update" role="status">Данные обновились. Проверьте новый расчёт перед подтверждением.</p>}
          {error ? (
            <div className="forecast-error">
              <p role="alert">{error}</p>
              <Button type="button" variant="outline" onClick={retry}>Пересчитать</Button>
            </div>
          ) : projection ? <Forecast projection={projection} /> : (
            <p className="forecast-loading" role="status"><LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> Рассчитываем изменения…</p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={confirming}>Оставить резерв</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={!projection || Boolean(error) || confirming || disabled} onClick={confirm}>
            {confirming ? "Отменяем…" : "Подтвердить отмену"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
