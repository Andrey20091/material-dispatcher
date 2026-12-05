import { useEffect, useRef } from "react";
import { PackageCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatQuantity } from "@/lib/format";
import { CancellationPreview } from "./cancellation-preview";
import { StatusBadge } from "./status-badge";

function IssueAction({ requestId, onConfirm, disabled }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" disabled={disabled}>
          <PackageCheck aria-hidden="true" /> Выдать материалы
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">Выдать материалы по заявке {requestId}?</AlertDialogTitle>
          <AlertDialogDescription>
            Подтвердите, что бригада получила все материалы по этому резерву.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Назад</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            Выдать материалы
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RequestDetails({ request, freeStock, revision, loading, onAction, onSyncWorkspace }) {
  const heading = useRef(null);
  const actionStarted = useRef(false);
  const items = Object.entries(request.items);
  const waiting = request.status === "waiting";
  const reserved = request.status === "reserved";
  const issued = request.status === "issued";

  useEffect(() => {
    if (actionStarted.current && !reserved) {
      actionStarted.current = false;
      heading.current?.focus({ preventScroll: true });
    }
  }, [reserved]);

  function confirm(action, expectedRevision) {
    actionStarted.current = true;
    return onAction(action, request.id, expectedRevision);
  }

  return (
    <article aria-labelledby="request-title" className="request-detail">
      <div className="detail-heading">
        <h2 id="request-title" ref={heading} tabIndex={-1}>Заявка {request.id}</h2>
        <StatusBadge status={request.status} />
      </div>
      <Separator />
      <section aria-labelledby="materials-title" className="materials-section">
        <h3 id="materials-title">Материалы заявки</h3>
        {items.length ? (
          <div className="data-grid">
            <Table aria-labelledby="materials-title" className="materials-table">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Материал</TableHead>
                  <TableHead scope="col">{issued ? "Выдано" : reserved ? "К выдаче" : "Нужно"}</TableHead>
                  {!issued && !reserved && <TableHead scope="col">Свободно</TableHead>}
                  {waiting && <TableHead scope="col">Дефицит</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map(([code, quantity]) => {
                  const deficit = Object.hasOwn(request.deficits, code) ? request.deficits[code] : 0;
                  return (
                    <TableRow key={code}>
                      <th scope="row">{code}</th>
                      <TableCell>{formatQuantity(quantity)}</TableCell>
                      {!issued && !reserved && <TableCell>{formatQuantity(freeStock[code])}</TableCell>}
                      {waiting && (
                        <TableCell data-deficit={Boolean(deficit)}>
                          {deficit ? formatQuantity(deficit) : "—"}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : <p className="text-sm text-muted-foreground">В заявке нет материалов.</p>}
      </section>
      {reserved && (
        <div className="reservation-actions">
          <IssueAction requestId={request.id} disabled={loading} onConfirm={() => confirm("issue")} />
          <CancellationPreview
            requestId={request.id}
            revision={revision}
            disabled={loading}
            onSyncWorkspace={onSyncWorkspace}
            onConfirm={(expectedRevision) => confirm("cancel", expectedRevision)}
          />
        </div>
      )}
    </article>
  );
}
