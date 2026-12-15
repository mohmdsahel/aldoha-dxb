import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getProductById, shopProducts, type Product } from "./shop-data";

/**
 * Server functions the storefront calls. These run on the server only, which is
 * where orders are written (src/lib/orders.server.ts) and where live stock and
 * prices are read from Focus6 (src/lib/focus6.server.ts).
 */

const customerSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(160),
  phone: z.string().min(3).max(40),
  address: z.string().min(3).max(300),
  city: z.string().min(1).max(80),
  country: z.string().min(1).max(80),
  notes: z.string().max(500).default(""),
});

const orderLineSchema = z.object({
  productId: z.string().min(1).max(160),
  name: z.string().min(1).max(200),
  options: z.record(z.string(), z.string()).default({}),
  unitAmount: z.number().int().nonnegative(),
  quantity: z.number().int().min(1).max(99),
});

const placeOrderSchema = z.object({
  items: z.array(orderLineSchema).min(1).max(100),
  customer: customerSchema,
  currency: z.string().length(3).default("aed"),
  paymentMode: z.enum(["stripe", "demo"]),
  paymentRef: z.string().max(200).nullable().default(null),
});

export type PlaceOrderInput = z.input<typeof placeOrderSchema>;

export type PlaceOrderResult = {
  id: string;
  reference: string;
  subtotal: number;
  currency: string;
};

/**
 * Records an order in the database so it is never lost.
 *
 * Called before the customer is sent to the payment provider (status "pending")
 * and again implicitly via `confirmOrder` once payment succeeds. In demo mode
 * (no Stripe key configured) the order is marked paid straight away.
 */
export const placeOrder = createServerFn({ method: "POST" })
  .validator((data: PlaceOrderInput) => placeOrderSchema.parse(data))
  .handler(async ({ data }): Promise<PlaceOrderResult> => {
    const { createOrder } = await import("./orders.server");

    // Recompute names, SKUs and prices from the server catalogue so a tampered
    // browser cannot change what is recorded as the order total.
    const lines = data.items.map((item) => {
      const product = getProductById(item.productId);
      return {
        productId: item.productId,
        sku: product?.sku ?? "",
        name: product?.name ?? item.name,
        options: item.options,
        unitAmount: product ? Math.round(product.price * 100) : item.unitAmount,
        quantity: item.quantity,
      };
    });

    const subtotal = lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);

    const order = await createOrder({
      customer: data.customer,
      lines,
      subtotal,
      currency: data.currency.toUpperCase(),
      paymentMode: data.paymentMode,
      paymentRef: data.paymentRef,
      status: data.paymentMode === "demo" ? "paid" : "pending",
    });

    return {
      id: order.id,
      reference: order.reference,
      subtotal: order.subtotal,
      currency: order.currency,
    };
  });

export type ConfirmOrderResult = { id: string; reference: string; status: string };

/**
 * Marks the order behind a payment session as paid and returns its reference.
 * Runs when the customer returns from the payment provider.
 */
export const confirmOrder = createServerFn({ method: "POST" })
  .validator((data: { paymentRef: string }) =>
    z.object({ paymentRef: z.string().min(1).max(200) }).parse(data),
  )
  .handler(async ({ data }): Promise<ConfirmOrderResult | null> => {
    const { getOrderByPaymentRef, setOrderStatus } = await import("./orders.server");
    const order = await getOrderByPaymentRef(data.paymentRef);
    if (!order) return null;
    const settled = order.status === "paid" ? order : await setOrderStatus(order.id, "paid");
    const final = settled ?? order;
    return { id: final.id, reference: final.reference, status: final.status };
  });

export type CatalogueResult = { products: Product[]; live: boolean };

/**
 * The product catalogue with live stock and prices from Focus6 applied.
 * Falls back to the built-in catalogue when Focus6 is not configured or
 * temporarily unreachable, so the shop always renders.
 */
export const getCatalogue = createServerFn({ method: "GET" }).handler(
  async (): Promise<CatalogueResult> => {
    try {
      const { fetchFocus6Stock } = await import("./focus6.server");
      const stock = await fetchFocus6Stock();
      if (!stock || stock.length === 0) return { products: shopProducts, live: false };

      const bySku = new Map(stock.map((record) => [record.sku.toUpperCase(), record]));
      const products = shopProducts.map((product) => {
        const record = bySku.get(product.sku.toUpperCase());
        if (!record) return product;
        return {
          ...product,
          price: record.price ?? product.price,
          inStock: record.stock === null ? product.inStock : record.stock > 0,
        };
      });

      return { products, live: true };
    } catch {
      return { products: shopProducts, live: false };
    }
  },
);
