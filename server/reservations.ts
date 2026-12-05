export type MaterialAmounts = Record<string, number>;
export type RequestStatus = "reserved" | "waiting" | "cancelled" | "issued";

export type RequestInput = {
  id: string;
  priority: 1 | 2 | 3;
  items: MaterialAmounts;
};

export type RequestState = RequestInput & {
  status: RequestStatus;
  deficits: MaterialAmounts;
};

export type ReservationState = {
  freeStock: MaterialAmounts;
  requests: RequestState[];
};

const MAX_REQUESTS = 500;
const MAX_MATERIALS = 100;
const MAX_REQUEST_ITEMS = 20;
const INVALID_IDENTIFIER_CHARACTERS = /[\s\p{Cc}]/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readAmounts(
  value: unknown,
  location: string,
  limit: number,
  minimum: number,
): MaterialAmounts {
  if (!isRecord(value)) {
    throw new Error(`${location}: нужен объект с кодами и количествами материалов.`);
  }

  const entries = Object.entries(value);
  if (entries.length > limit) {
    throw new Error(`${location}: максимум позиций — ${limit}.`);
  }

  return Object.fromEntries(entries.map(([code, quantity]) => {
    if (!code.trim()) {
      throw new Error(`${location}: код материала не может быть пустым.`);
    }
    if (INVALID_IDENTIFIER_CHARACTERS.test(code)) {
      throw new Error(`${location}: код материала не может содержать пробелы или управляющие символы.`);
    }
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < minimum) {
      const expected = minimum === 0 ? "целым числом от 0" : "положительным целым числом";
      throw new Error(`${location}: количество материала «${code}» должно быть ${expected} в диапазоне точных целых чисел.`);
    }
    return [code, quantity];
  }));
}

function readRequests(value: unknown, stock: MaterialAmounts): RequestState[] {
  if (!Array.isArray(value)) {
    throw new Error("Поле «requests» должно содержать массив заявок.");
  }
  if (value.length > MAX_REQUESTS) {
    throw new Error(`В одном файле может быть не более ${MAX_REQUESTS} заявок.`);
  }

  const ids = new Set<string>();
  return value.map((request, index) => {
    if (!isRecord(request) || typeof request.id !== "string" || !request.id.trim()) {
      throw new Error(`У заявки № ${index + 1} нужен непустой текстовый идентификатор «id».`);
    }
    const { id, priority } = request;
    if (INVALID_IDENTIFIER_CHARACTERS.test(id)) {
      throw new Error(`У заявки № ${index + 1} идентификатор «id» не может содержать пробелы или управляющие символы.`);
    }
    if (ids.has(id)) {
      throw new Error(`Идентификатор заявки «${id}» встречается несколько раз.`);
    }
    ids.add(id);

    if (priority !== 1 && priority !== 2 && priority !== 3) {
      throw new Error(`У заявки «${id}» приоритет должен быть равен 1, 2 или 3.`);
    }
    const items = readAmounts(request.items, `Заявка «${id}»`, MAX_REQUEST_ITEMS, 1);
    const itemCodes = Object.keys(items);
    if (itemCodes.length === 0) {
      throw new Error(`Заявка «${id}»: укажите хотя бы один материал.`);
    }
    for (const code of itemCodes) {
      if (!Object.hasOwn(stock, code)) {
        throw new Error(`Материал «${code}» из заявки «${id}» отсутствует в списке остатков.`);
      }
    }

    return { id, priority, items, status: "waiting", deficits: {} };
  });
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function requestNumber(id: string): string | undefined {
  return id.match(/(?:^|[^0-9])([0-9]+)$/u)?.[1].replace(/^0+(?=[0-9])/u, "");
}

function compareRequests(left: RequestInput, right: RequestInput): number {
  if (left.priority !== right.priority) {
    return left.priority - right.priority;
  }

  const leftNumber = requestNumber(left.id);
  const rightNumber = requestNumber(right.id);
  if (leftNumber === undefined || rightNumber === undefined) {
    if (leftNumber !== rightNumber) return leftNumber === undefined ? 1 : -1;
    return compareText(left.id, right.id);
  }

  return leftNumber.length - rightNumber.length
    || compareText(leftNumber, rightNumber)
    || compareText(left.id, right.id);
}

function findDeficits(items: MaterialAmounts, freeStock: MaterialAmounts): MaterialAmounts {
  const deficits: [string, number][] = [];
  for (const [code, quantity] of Object.entries(items)) {
    const missing = quantity - freeStock[code];
    if (missing > 0) deficits.push([code, missing]);
  }
  return Object.fromEntries(deficits);
}

function allocateWaiting(
  requests: RequestState[],
  freeStock: MaterialAmounts,
): { state: ReservationState; newlyReserved: string[] } {
  const newlyReserved: string[] = [];
  const allocated = requests.map((request): RequestState => {
    if (request.status !== "waiting") return request;

    const items = Object.entries(request.items);
    if (items.some(([code, quantity]) => quantity > freeStock[code])) return request;

    for (const [code, quantity] of items) {
      freeStock[code] -= quantity;
    }
    newlyReserved.push(request.id);
    return { ...request, status: "reserved", deficits: {} };
  });

  return {
    state: {
      freeStock,
      requests: allocated.map((request) => request.status === "waiting"
        ? { ...request, deficits: findDeficits(request.items, freeStock) }
        : request),
    },
    newlyReserved,
  };
}

export function importReservations(jsonText: string): ReservationState {
  let data: unknown;
  try {
    data = JSON.parse(jsonText.replace(/^\uFEFF/u, ""));
  } catch {
    throw new Error("Файл содержит некорректный JSON.");
  }

  if (!isRecord(data)) {
    throw new Error("Файл должен содержать объект с полями «stock» и «requests».");
  }

  const freeStock = readAmounts(data.stock, "Остатки на складе («stock»)", MAX_MATERIALS, 0);
  const requests = readRequests(data.requests, freeStock).sort(compareRequests);
  return allocateWaiting(requests, freeStock).state;
}

export function cancelReservation(
  state: ReservationState,
  id: string,
): { state: ReservationState; newlyReserved: string[] } {
  const reserved = state.requests.find((request) => request.id === id);
  if (reserved?.status !== "reserved") {
    throw new Error(`У заявки «${id}» нет действующего резерва.`);
  }

  const freeStock = { ...state.freeStock };
  for (const [code, quantity] of Object.entries(reserved.items)) {
    freeStock[code] += quantity;
  }
  const requests = state.requests.map((request): RequestState => request === reserved
    ? { ...request, status: "cancelled", deficits: {} }
    : request);

  return allocateWaiting(requests, freeStock);
}

export function issueMaterials(
  state: ReservationState,
  id: string,
): { state: ReservationState; items: MaterialAmounts } {
  const reserved = state.requests.find((request) => request.id === id);
  if (reserved?.status !== "reserved") {
    throw new Error(`У заявки «${id}» нет действующего резерва для выдачи.`);
  }

  const requests = state.requests.map((request): RequestState => request === reserved
    ? { ...request, status: "issued" }
    : request);

  return { state: { ...state, requests }, items: { ...reserved.items } };
}

export function serializeReservations(state: ReservationState): string {
  const requests = state.requests
    .map(({ id, status, deficits }) => ({ id, status, shortages: deficits }))
    .sort((left, right) => compareText(left.id, right.id));

  return `${JSON.stringify({ requests, free_stock: state.freeStock }, null, 2)}\n`;
}
