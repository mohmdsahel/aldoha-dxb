export const SHIPMENT_STATUSES = ["pending", "shipped", "delivered", "cancelled"] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const FULFILLMENT_STATUSES = ["unfulfilled", "partially_fulfilled", "fulfilled"] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export type FulfillmentLineInput = {
  productId: string;
  sku?: string | undefined;
  name: string;
  options?: Record<string, string> | undefined;
  quantity: number;
};

export type FulfillmentShipmentInput = {
  status: string;
  items: Array<{ lineIndex: number; lineKey: string; quantity: number }>;
};

export type FulfillmentLineState = {
  lineIndex: number;
  lineKey: string;
  productId: string;
  sku: string;
  name: string;
  options: Record<string, string>;
  ordered: number;
  allocated: number;
  shipped: number;
  pending: number;
  remaining: number;
};

export type FulfillmentSummary = {
  status: FulfillmentStatus;
  lines: FulfillmentLineState[];
  totalOrdered: number;
  totalAllocated: number;
  totalShipped: number;
  totalPending: number;
  totalRemaining: number;
  allShipped: boolean;
};

export const normalizeOptions = (options?: Record<string, string> | null): Record<string, string> =>
  Object.fromEntries(
    Object.entries(options ?? {})
      .map(([key, value]) => [key.trim(), String(value).trim()] as const)
      .filter(([key, value]) => key !== "" && value !== "")
      .sort((left, right) => left[0].localeCompare(right[0])),
  );

export const orderLineKey = (line: {
  productId: string;
  options?: Record<string, string> | null | undefined;
}): string => `${line.productId}:${JSON.stringify(normalizeOptions(line.options))}`;

export const buildFulfillmentSummary = (
  lines: FulfillmentLineInput[],
  shipments: FulfillmentShipmentInput[],
): FulfillmentSummary => {
  const state: FulfillmentLineState[] = lines.map((line, lineIndex) => {
    const options = normalizeOptions(line.options);
    return {
      lineIndex,
      lineKey: orderLineKey(line),
      productId: line.productId,
      sku: line.sku ?? "",
      name: line.name,
      options,
      ordered: line.quantity,
      allocated: 0,
      shipped: 0,
      pending: 0,
      remaining: line.quantity,
    };
  });

  for (const shipment of shipments) {
    if (shipment.status === "cancelled") continue;
    for (const item of shipment.items) {
      const target =
        state[item.lineIndex] && state[item.lineIndex]!.lineKey === item.lineKey
          ? state[item.lineIndex]!
          : state.find((candidate) => candidate.lineKey === item.lineKey);
      if (!target) continue;
      const quantity = Math.max(0, item.quantity);
      target.allocated += quantity;
      if (shipment.status === "pending") target.pending += quantity;
      if (shipment.status === "shipped" || shipment.status === "delivered") {
        target.shipped += quantity;
      }
    }
  }

  for (const line of state) {
    line.remaining = Math.max(0, line.ordered - line.allocated);
    line.shipped = Math.min(line.shipped, line.ordered);
    line.pending = Math.min(line.pending, Math.max(0, line.ordered - line.shipped));
  }

  const totalOrdered = state.reduce((sum, line) => sum + line.ordered, 0);
  const totalAllocated = state.reduce((sum, line) => sum + line.allocated, 0);
  const totalShipped = state.reduce((sum, line) => sum + line.shipped, 0);
  const totalPending = state.reduce((sum, line) => sum + line.pending, 0);
  const totalRemaining = state.reduce((sum, line) => sum + line.remaining, 0);
  const allShipped = state.length > 0 ? state.every((line) => line.shipped >= line.ordered) : true;
  const status: FulfillmentStatus = allShipped
    ? "fulfilled"
    : state.some((line) => line.shipped > 0 || line.pending > 0)
      ? "partially_fulfilled"
      : "unfulfilled";

  return {
    status,
    lines: state,
    totalOrdered,
    totalAllocated,
    totalShipped,
    totalPending,
    totalRemaining,
    allShipped,
  };
};
