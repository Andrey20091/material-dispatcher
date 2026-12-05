import { Badge } from "@/components/ui/badge";

const labels = {
  reserved: "В резерве",
  waiting: "Ожидает материалов",
  cancelled: "Резерв отменён",
  issued: "Выдано",
};

export function StatusBadge({ status }) {
  return (
    <Badge variant="secondary" className="status-badge" data-status={status}>
      <span className="status-dot" aria-hidden="true" />
      {labels[status]}
    </Badge>
  );
}
