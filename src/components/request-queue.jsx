import { FileText } from "lucide-react";
import { StatusBadge } from "./status-badge";

export function RequestQueue({ requests, selectedId, highlighted, onSelect }) {
  const recentlyReserved = new Set(highlighted);

  return (
    <section className="request-queue" aria-labelledby="queue-title">
      <h2 id="queue-title">Заявки</h2>
      {requests.length ? (
        <ul className="queue-list">
          {requests.map(({ id, priority, status }) => (
            <li key={id}>
              <button
                type="button"
                className="queue-item"
                aria-controls="request-details"
                aria-pressed={id === selectedId}
                data-recent={recentlyReserved.has(id)}
                onClick={(event) => onSelect(id, event)}
              >
                <FileText size={18} aria-hidden="true" className="queue-icon" />
                <span className="queue-request"><strong>{id}</strong><span>Приоритет {priority}</span></span>
                <StatusBadge status={status} />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">В загруженном файле нет заявок.</p>}
    </section>
  );
}
