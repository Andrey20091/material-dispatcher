import { Dialog } from "radix-ui";
import { FileUp, History, PackageCheck, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatQuantity } from "@/lib/format";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

const events = {
  imported: { title: "Набор загружен", Icon: FileUp },
  issued: { title: "Материалы выданы", Icon: PackageCheck },
  cancelled: { title: "Резерв отменён", Icon: Undo2 },
};

function JournalRecord({ entry }) {
  const { title, Icon } = events[entry.kind];
  const materials = Object.entries(entry.items ?? {});

  return (
    <li className="journal-record">
      <div className="journal-event-icon" data-kind={entry.kind}><Icon size={18} aria-hidden="true" /></div>
      <div className="journal-record-body">
        <h3>{title}{entry.requestId && <span className="journal-request"> · {entry.requestId}</span>}</h3>
        <time dateTime={entry.occurredAt}>{dateFormat.format(new Date(entry.occurredAt))}</time>
        {entry.kind === "imported" && (
          <p>Заявок — {formatQuantity(entry.requestCount)} · Материалов — {formatQuantity(entry.materialCount)}</p>
        )}
        {materials.length > 0 && (
          <dl className="journal-items" aria-label="Материалы">
            {materials.map(([code, quantity]) => (
              <div key={code}><dt>{code}</dt><dd>{formatQuantity(quantity)}</dd></div>
            ))}
          </dl>
        )}
        {entry.newlyReserved?.length > 0 && <p>Новый резерв — {entry.newlyReserved.join(", ")}.</p>}
      </div>
    </li>
  );
}

export function Journal({ entries, disabled }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          <History aria-hidden="true" /> Журнал
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="journal-overlay" />
        <Dialog.Content className="journal-panel">
          <header className="journal-header">
            <div className="min-w-0">
              <Dialog.Title>Журнал операций</Dialog.Title>
              <Dialog.Description>Импорт, отмена резервов и выдача по текущему набору.</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Закрыть журнал"><X aria-hidden="true" /></Button>
            </Dialog.Close>
          </header>
          {entries.length ? (
            <ol className="journal-list">{entries.map((entry) => <JournalRecord key={entry.id} entry={entry} />)}</ol>
          ) : <p className="journal-empty">Операций пока нет.</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
