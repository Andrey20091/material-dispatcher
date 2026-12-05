import { useMemo, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatQuantity } from "@/lib/format";
import { summarizeWarehouse } from "@/lib/warehouse";
import { StatusBadge } from "./status-badge";
import "./warehouse.css";

const columns = [
  { key: "free", label: "Свободно" },
  { key: "reserved", label: "В резерве" },
  { key: "issued", label: "Выдано" },
];

function MaterialDetails({ row, onNavigate, onCloseAutoFocus }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="journal-overlay" />
      <Dialog.Content className="journal-panel" onCloseAutoFocus={onCloseAutoFocus}>
        <header className="journal-header">
          <div className="min-w-0">
            <Dialog.Title className="wrap-anywhere">Материал {row.code}</Dialog.Title>
            <Dialog.Description>Резервы и выдача по текущему набору.</Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="Закрыть сведения о материале">
              <X aria-hidden="true" />
            </Button>
          </Dialog.Close>
        </header>
        <div className="journal-list warehouse-detail-body">
          <dl className="warehouse-detail-totals" aria-label="Количества по материалу">
            {columns.map(({ key, label }) => (
              <div key={key} data-balance={key}>
                <dt>{label}</dt>
                <dd>{formatQuantity(row[key])}</dd>
              </div>
            ))}
          </dl>
          <h3 id="material-requests-title">Связанные заявки</h3>
          {row.requests.length ? (
            <div className="data-grid warehouse-detail-requests">
              <Table aria-labelledby="material-requests-title">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Заявка</TableHead>
                    <TableHead scope="col">Статус</TableHead>
                    <TableHead scope="col">Кол-во</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {row.requests.map(({ id, status, quantity }) => (
                    <TableRow key={id}>
                      <th scope="row">
                        <button type="button" className="warehouse-link" onClick={() => onNavigate(id)}>
                          <span>{id}</span>
                          <ChevronRight size={14} aria-hidden="true" />
                        </button>
                      </th>
                      <TableCell><StatusBadge status={status} /></TableCell>
                      <TableCell>{formatQuantity(quantity)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : <p className="warehouse-detail-empty">У материала пока нет резервов и выдач.</p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

export function Warehouse({ reservation, onSelectRequest }) {
  const rows = useMemo(() => summarizeWarehouse(reservation), [reservation]);
  const [detailCode, setDetailCode] = useState(null);
  const [open, setOpen] = useState(false);
  const materialTrigger = useRef(null);
  const requestToOpen = useRef(null);
  const detail = rows.find(({ code }) => code === detailCode);

  function showMaterial(event, code) {
    materialTrigger.current = event.currentTarget;
    setDetailCode(code);
    setOpen(true);
  }

  function navigateToRequest(id) {
    requestToOpen.current = id;
    setOpen(false);
  }

  function restoreFocus(event) {
    event.preventDefault();
    const id = requestToOpen.current;
    requestToOpen.current = null;
    if (id !== null) {
      onSelectRequest(id);
    } else {
      materialTrigger.current?.focus();
    }
  }

  return (
    <section className="warehouse" aria-labelledby="warehouse-title">
      <h2 id="warehouse-title">Склад</h2>
      {rows.length ? (
        <>
          <p id="warehouse-description">Выберите материал, чтобы посмотреть связанные заявки.</p>
          <div className="data-grid warehouse-inventory">
            <Table aria-describedby="warehouse-description" aria-labelledby="warehouse-title">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Материал</TableHead>
                  {columns.map(({ key, label }) => <TableHead key={key} scope="col" data-balance={key}>{label}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.code}>
                    <th scope="row">
                      <button type="button" className="warehouse-link" aria-haspopup="dialog" onClick={(event) => showMaterial(event, row.code)}>
                        <span>{row.code}</span>
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </th>
                    {columns.map(({ key }) => <TableCell key={key} data-balance={key}>{formatQuantity(row[key])}</TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Dialog.Root open={open && Boolean(detail)} onOpenChange={setOpen}>
            {detail && <MaterialDetails row={detail} onNavigate={navigateToRequest} onCloseAutoFocus={restoreFocus} />}
          </Dialog.Root>
        </>
      ) : <p className="mt-4 text-sm text-muted-foreground">В загруженном файле нет складских позиций.</p>}
    </section>
  );
}
