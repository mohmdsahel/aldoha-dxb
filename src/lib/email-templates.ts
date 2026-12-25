import { formatMoneyMinor } from "./pricing";

export type EmailContent = {
  subject: string;
  html: string;
  text: string;
};

export type EmailSeller = {
  name: string;
  email: string;
  phone: string;
  address: string;
};

export type EmailOrderLine = {
  name: string;
  options?: Record<string, string> | undefined;
  quantity: number;
  lineTotal: number;
};

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[character] ?? character;
  });

const money = (minor: number, currency: string): string => formatMoneyMinor(minor, currency);

const optionsLabel = (options?: Record<string, string> | undefined): string => {
  if (!options) return "";
  const entries = Object.entries(options).filter(([, value]) => value !== "");
  return entries.map(([key, value]) => `${key}: ${value}`).join(", ");
};

const renderLayout = (input: {
  title: string;
  preheader: string;
  bodyHtml: string;
  seller: EmailSeller;
}): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(input.title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#17202b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(input.preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f5f8;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="background-color:#0f2742;padding:22px 28px;color:#ffffff;">
                <p style="margin:0;font-size:18px;font-weight:700;letter-spacing:0.02em;">${esc(input.seller.name)}</p>
                <p style="margin:4px 0 0;font-size:12px;letter-spacing:0.14em;text-transform:uppercase;color:#c8a24a;">4x4 accessories &amp; styling</p>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0f2742;">${esc(input.title)}</h1>
                ${input.bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#5b6775;">
                <p style="margin:0 0 4px;font-weight:700;color:#0f2742;">${esc(input.seller.name)}</p>
                ${input.seller.address ? `<p style="margin:0;">${esc(input.seller.address)}</p>` : ""}
                <p style="margin:0;">
                  ${input.seller.phone ? `Tel: ${esc(input.seller.phone)}` : ""}${input.seller.phone && input.seller.email ? " · " : ""}${input.seller.email ? `<a href="mailto:${esc(input.seller.email)}" style="color:#0f2742;">${esc(input.seller.email)}</a>` : ""}
                </p>
                <p style="margin:10px 0 0;color:#7b8794;">This is an automated message about your order or account.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

const p = (text: string): string =>
  `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${text}</p>`;

const button = (label: string, url?: string | null): string =>
  url
    ? `<p style="margin:22px 0 6px;"><a href="${esc(url)}" style="display:inline-block;background-color:#0f2742;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:4px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">${esc(label)}</a></p>`
    : "";

const summaryTable = (rows: Array<[string, string]>): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 20px;border-collapse:collapse;font-size:14px;">${rows
    .map(
      ([label, value]) =>
        `<tr>${
          label === ""
            ? `<td colspan="2" style="padding:8px 0;border-top:1px solid #e2e8f0;font-weight:700;color:#0f2742;text-align:right;">${value}</td>`
            : `<td style="padding:6px 0;color:#5b6775;">${label}</td><td style="padding:6px 0;text-align:right;color:#17202b;">${value}</td>`
        }</tr>`,
    )
    .join("")}</table>`;

const itemsTable = (lines: EmailOrderLine[], currency: string): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 18px;border-collapse:collapse;font-size:14px;">
    ${lines
      .map((line) => {
        const opts = optionsLabel(line.options);
        return `<tr>
          <td style="padding:8px 0;border-top:1px solid #e2e8f0;color:#17202b;">
            ${esc(line.name)}${opts ? `<br /><span style="font-size:12px;color:#64748b;">${esc(opts)}</span>` : ""}
          </td>
          <td style="padding:8px 0;border-top:1px solid #e2e8f0;text-align:center;color:#5b6775;white-space:nowrap;">× ${line.quantity}</td>
          <td style="padding:8px 0;border-top:1px solid #e2e8f0;text-align:right;color:#17202b;white-space:nowrap;">${esc(money(line.lineTotal, currency))}</td>
        </tr>`;
      })
      .join("")}
  </table>`;

const itemListTable = (
  lines: Array<{ name: string; options?: Record<string, string> | undefined; quantity: number }>,
): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 18px;border-collapse:collapse;font-size:14px;">
    ${lines
      .map((line) => {
        const opts = optionsLabel(line.options);
        return `<tr>
          <td style="padding:8px 0;border-top:1px solid #e2e8f0;color:#17202b;">
            ${esc(line.name)}${opts ? `<br /><span style="font-size:12px;color:#64748b;">${esc(opts)}</span>` : ""}
          </td>
          <td style="padding:8px 0;border-top:1px solid #e2e8f0;text-align:center;color:#5b6775;white-space:nowrap;">× ${line.quantity}</td>
        </tr>`;
      })
      .join("")}
  </table>`;

const plainItems = (
  lines: Array<{ name: string; options?: Record<string, string> | undefined; quantity: number }>,
): string =>
  lines
    .map((line) => {
      const opts = optionsLabel(line.options);
      return `- ${line.name}${opts ? ` (${opts})` : ""} × ${line.quantity}`;
    })
    .join("\n");

export type OrderConfirmationEmailInput = {
  customerName: string;
  orderReference: string;
  currency: string;
  lines: EmailOrderLine[];
  subtotal: number;
  discount: number;
  shippingName: string | null;
  shippingAmount: number;
  taxRateBp: number;
  taxAmount: number;
  taxInclusive: boolean;
  total: number;
  deliveryAddress: string;
  notes?: string | undefined;
  invoiceNumber?: string | null | undefined;
  invoiceUrl?: string | null | undefined;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

export const orderConfirmationEmail = (input: OrderConfirmationEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const summaryRows: Array<[string, string]> = [
    ["Subtotal", esc(money(input.subtotal, input.currency))],
  ];
  if (input.discount > 0) {
    summaryRows.push(["Discount", `− ${esc(money(input.discount, input.currency))}`]);
  }
  if (input.shippingName) {
    summaryRows.push([
      `Delivery (${esc(input.shippingName)})`,
      input.shippingAmount > 0 ? esc(money(input.shippingAmount, input.currency)) : "Free",
    ]);
  }
  if (input.taxAmount > 0) {
    const rate = (input.taxRateBp / 100).toFixed(0);
    summaryRows.push([
      `VAT (${rate}%${input.taxInclusive ? ", included" : ""})`,
      esc(money(input.taxAmount, input.currency)),
    ]);
  }
  summaryRows.push(["", esc(money(input.total, input.currency))]);

  const bodyHtml = [
    p(esc(greeting)),
    p(
      `Thank you for your order <strong>${esc(input.orderReference)}</strong>. Payment has been confirmed and we are preparing your items.`,
    ),
    itemsTable(input.lines, input.currency),
    summaryTable(summaryRows),
    p(
      `<strong>Delivery address</strong><br />${esc(input.deliveryAddress).replace(/\n/g, "<br />")}`,
    ),
    input.notes ? p(`<strong>Order notes:</strong> ${esc(input.notes)}`) : "",
    input.invoiceNumber
      ? p(`Your tax invoice number is <strong>${esc(input.invoiceNumber)}</strong>.`)
      : "",
    button("View invoice", input.invoiceUrl),
    button("View your order", input.orderUrl),
  ].join("");

  const text = [
    greeting,
    "",
    `Thank you for your order ${input.orderReference}. Payment has been confirmed and we are preparing your items.`,
    "",
    plainItems(input.lines),
    "",
    `Subtotal: ${money(input.subtotal, input.currency)}`,
    input.discount > 0 ? `Discount: -${money(input.discount, input.currency)}` : "",
    input.shippingName
      ? `Delivery (${input.shippingName}): ${input.shippingAmount > 0 ? money(input.shippingAmount, input.currency) : "Free"}`
      : "",
    input.taxAmount > 0
      ? `VAT (${(input.taxRateBp / 100).toFixed(0)}%${input.taxInclusive ? ", included" : ""}): ${money(input.taxAmount, input.currency)}`
      : "",
    `Total: ${money(input.total, input.currency)}`,
    "",
    "Delivery address:",
    input.deliveryAddress,
    input.notes ? `\nOrder notes: ${input.notes}` : "",
    input.invoiceNumber ? `\nTax invoice: ${input.invoiceNumber}` : "",
    input.invoiceUrl ? `Invoice: ${input.invoiceUrl}` : "",
    input.orderUrl ? `Order: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");

  return {
    subject: `Order ${input.orderReference} confirmed — ${input.seller.name}`,
    html: renderLayout({
      title: "Order confirmed",
      preheader: `We received payment for order ${input.orderReference}.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type ShipmentShippedEmailInput = {
  customerName: string;
  orderReference: string;
  shipmentReference: string;
  carrier: string;
  service?: string | undefined;
  trackingNumber?: string | null | undefined;
  trackingUrl?: string | null | undefined;
  items: Array<{ name: string; options?: Record<string, string> | undefined; quantity: number }>;
  remainingItems?: number | undefined;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

export const shipmentShippedEmail = (input: ShipmentShippedEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const carrierLabel = [input.carrier, input.service].filter(Boolean).join(" — ");
  const rows: Array<[string, string]> = [["Shipment", esc(input.shipmentReference)]];
  if (carrierLabel) rows.push(["Carrier", esc(carrierLabel)]);
  if (input.trackingNumber) rows.push(["Tracking number", esc(input.trackingNumber)]);
  if (input.trackingUrl) {
    rows.push([
      "Tracking link",
      `<a href="${esc(input.trackingUrl)}" style="color:#0f2742;">Track shipment</a>`,
    ]);
  }

  const bodyHtml = [
    p(esc(greeting)),
    p(
      `Good news — items from order <strong>${esc(input.orderReference)}</strong> have been shipped.`,
    ),
    summaryTable(rows),
    itemListTable(input.items),
    input.remainingItems && input.remainingItems > 0
      ? p(`${input.remainingItems} item(s) from your order will follow in a separate shipment.`)
      : "",
    input.trackingUrl ? button("Track your shipment", input.trackingUrl) : "",
    button("View your order", input.orderUrl),
  ].join("");

  const text = [
    greeting,
    "",
    `Items from order ${input.orderReference} have been shipped.`,
    `Shipment: ${input.shipmentReference}`,
    carrierLabel ? `Carrier: ${carrierLabel}` : "",
    input.trackingNumber ? `Tracking number: ${input.trackingNumber}` : "",
    input.trackingUrl ? `Tracking: ${input.trackingUrl}` : "",
    "",
    plainItems(input.items),
    input.remainingItems && input.remainingItems > 0
      ? `\n${input.remainingItems} item(s) will follow in a separate shipment.`
      : "",
    input.orderUrl ? `\nOrder: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");

  return {
    subject: `Order ${input.orderReference} has shipped — ${input.seller.name}`,
    html: renderLayout({
      title: "Your order is on its way",
      preheader: `Shipment ${input.shipmentReference} for order ${input.orderReference} is on its way.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type ShipmentDeliveredEmailInput = {
  customerName: string;
  orderReference: string;
  shipmentReference: string;
  carrier?: string | undefined;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

export const shipmentDeliveredEmail = (input: ShipmentDeliveredEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const bodyHtml = [
    p(esc(greeting)),
    p(
      `Shipment <strong>${esc(input.shipmentReference)}</strong> for order <strong>${esc(input.orderReference)}</strong> has been delivered.`,
    ),
    p("We hope everything arrived in good condition. If you need help, just reply to this email."),
    button("View your order", input.orderUrl),
  ].join("");
  const text = [
    greeting,
    "",
    `Shipment ${input.shipmentReference} for order ${input.orderReference} has been delivered.`,
    "If you need help with your order, contact us and we will be glad to assist.",
    input.orderUrl ? `\nOrder: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
  return {
    subject: `Order ${input.orderReference} delivered — ${input.seller.name}`,
    html: renderLayout({
      title: "Your order has been delivered",
      preheader: `Shipment ${input.shipmentReference} was delivered.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type OrderCancelledEmailInput = {
  customerName: string;
  orderReference: string;
  reason: string;
  currency: string;
  refundAmount?: number | undefined;
  restocked: boolean;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

export const orderCancelledEmail = (input: OrderCancelledEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const bodyHtml = [
    p(esc(greeting)),
    p(`Your order <strong>${esc(input.orderReference)}</strong> has been cancelled.`),
    input.reason ? p(`<strong>Reason:</strong> ${esc(input.reason)}`) : "",
    typeof input.refundAmount === "number" && input.refundAmount > 0
      ? p(
          `A refund of <strong>${esc(money(input.refundAmount, input.currency))}</strong> has been issued to your original payment method. It may take several business days to appear depending on your bank.`,
        )
      : "",
    input.restocked ? p("The items from this order have been returned to our stock.") : "",
    button("View your account", input.orderUrl),
  ].join("");
  const text = [
    greeting,
    "",
    `Your order ${input.orderReference} has been cancelled.`,
    input.reason ? `Reason: ${input.reason}` : "",
    typeof input.refundAmount === "number" && input.refundAmount > 0
      ? `A refund of ${money(input.refundAmount, input.currency)} has been issued to your original payment method.`
      : "",
    input.restocked ? "The items from this order have been returned to our stock." : "",
    input.orderUrl ? `\nAccount: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
  return {
    subject: `Order ${input.orderReference} cancelled — ${input.seller.name}`,
    html: renderLayout({
      title: "Order cancelled",
      preheader: `Order ${input.orderReference} has been cancelled.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type RefundIssuedEmailInput = {
  customerName: string;
  orderReference: string;
  currency: string;
  amount: number;
  reason?: string | undefined;
  creditNoteNumber?: string | null | undefined;
  creditNoteUrl?: string | null | undefined;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

export const refundIssuedEmail = (input: RefundIssuedEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const rows: Array<[string, string]> = [
    ["Order", esc(input.orderReference)],
    ["Refund amount", esc(money(input.amount, input.currency))],
  ];
  if (input.creditNoteNumber) rows.push(["Credit note", esc(input.creditNoteNumber)]);
  const bodyHtml = [
    p(esc(greeting)),
    p(`We have issued a refund for order <strong>${esc(input.orderReference)}</strong>.`),
    summaryTable(rows),
    input.reason ? p(`<strong>Reason:</strong> ${esc(input.reason)}`) : "",
    p(
      "Refunds are returned to the original payment method and can take several business days to appear.",
    ),
    button("View credit note", input.creditNoteUrl),
    button("View your order", input.orderUrl),
  ].join("");
  const text = [
    greeting,
    "",
    `We have issued a refund for order ${input.orderReference}.`,
    `Refund amount: ${money(input.amount, input.currency)}`,
    input.creditNoteNumber ? `Credit note: ${input.creditNoteNumber}` : "",
    input.reason ? `Reason: ${input.reason}` : "",
    "Refunds are returned to the original payment method and can take several business days to appear.",
    input.creditNoteUrl ? `Credit note: ${input.creditNoteUrl}` : "",
    input.orderUrl ? `Order: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
  return {
    subject: `Refund issued for order ${input.orderReference} — ${input.seller.name}`,
    html: renderLayout({
      title: "Refund issued",
      preheader: `A refund of ${money(input.amount, input.currency)} was issued for order ${input.orderReference}.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type ReturnUpdateEmailInput = {
  customerName: string;
  orderReference: string;
  returnReference: string;
  status: string;
  adminNote?: string | undefined;
  items: Array<{ name: string; quantity: number }>;
  orderUrl?: string | null | undefined;
  seller: EmailSeller;
};

const RETURN_STATUS_COPY: Record<string, { label: string; message: string }> = {
  requested: {
    label: "requested",
    message: "We received your return request and will review it shortly.",
  },
  approved: {
    label: "approved",
    message:
      "Your return has been approved. Please send the items back using the instructions from our team.",
  },
  rejected: {
    label: "rejected",
    message: "After reviewing your request, we are unable to approve this return.",
  },
  received: {
    label: "received",
    message: "We received the returned items and will process the refund shortly.",
  },
  refunded: {
    label: "refunded",
    message: "Your return has been completed and the refund has been processed.",
  },
};

export const returnUpdateEmail = (input: ReturnUpdateEmailInput): EmailContent => {
  const copy = RETURN_STATUS_COPY[input.status] ?? {
    label: input.status,
    message: "The status of your return has been updated.",
  };
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const rows: Array<[string, string]> = [
    ["Return", esc(input.returnReference)],
    ["Order", esc(input.orderReference)],
    ["Status", esc(copy.label)],
  ];
  const bodyHtml = [
    p(esc(greeting)),
    p(esc(copy.message)),
    summaryTable(rows),
    `<p style="margin:0 0 6px;font-size:14px;color:#17202b;"><strong>Items</strong></p><p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${input.items
      .map((item) => `${esc(item.name)} × ${item.quantity}`)
      .join("<br />")}</p>`,
    input.adminNote ? p(`<strong>Note from our team:</strong> ${esc(input.adminNote)}`) : "",
    button("View your account", input.orderUrl),
  ].join("");
  const text = [
    greeting,
    "",
    copy.message,
    `Return: ${input.returnReference}`,
    `Order: ${input.orderReference}`,
    `Status: ${copy.label}`,
    "",
    "Items:",
    ...input.items.map((item) => `- ${item.name} × ${item.quantity}`),
    input.adminNote ? `\nNote: ${input.adminNote}` : "",
    input.orderUrl ? `\nAccount: ${input.orderUrl}` : "",
    "",
    `${input.seller.name}${input.seller.phone ? ` · ${input.seller.phone}` : ""}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
  return {
    subject: `Return ${input.returnReference} ${copy.label} — ${input.seller.name}`,
    html: renderLayout({
      title: `Return ${copy.label}`,
      preheader: `Update on return ${input.returnReference} for order ${input.orderReference}.`,
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type PasswordResetEmailInput = {
  customerName: string;
  resetUrl: string;
  expiresMinutes: number;
  seller: EmailSeller;
};

export const passwordResetEmail = (input: PasswordResetEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const bodyHtml = [
    p(esc(greeting)),
    p("We received a request to reset the password for your account."),
    p(
      `Click the button below to choose a new password. This link is valid for ${input.expiresMinutes} minutes and can only be used once.`,
    ),
    button("Reset password", input.resetUrl),
    p(
      `<span style="font-size:12px;color:#64748b;">If the button does not work, paste this link into your browser:<br /><a href="${esc(input.resetUrl)}" style="color:#0f2742;word-break:break-all;">${esc(input.resetUrl)}</a></span>`,
    ),
    p(
      "If you did not request a password reset, you can ignore this email; your password will remain unchanged.",
    ),
  ].join("");
  const text = [
    greeting,
    "",
    "We received a request to reset the password for your account.",
    `Use this link within ${input.expiresMinutes} minutes (single use):`,
    input.resetUrl,
    "",
    "If you did not request a password reset, you can ignore this email.",
    "",
    `${input.seller.name}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ].join("\n");
  return {
    subject: `Reset your password — ${input.seller.name}`,
    html: renderLayout({
      title: "Reset your password",
      preheader: "Use this single-use link to set a new password.",
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};

export type EmailVerificationEmailInput = {
  customerName: string;
  verifyUrl: string;
  expiresHours: number;
  seller: EmailSeller;
};

export const emailVerificationEmail = (input: EmailVerificationEmailInput): EmailContent => {
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hello,";
  const bodyHtml = [
    p(esc(greeting)),
    p(
      "Thanks for creating an account. Please confirm your email address so we can send you order updates and receipts.",
    ),
    p(`This link is valid for ${input.expiresHours} hours and can only be used once.`),
    button("Verify email address", input.verifyUrl),
    p(
      `<span style="font-size:12px;color:#64748b;">If the button does not work, paste this link into your browser:<br /><a href="${esc(input.verifyUrl)}" style="color:#0f2742;word-break:break-all;">${esc(input.verifyUrl)}</a></span>`,
    ),
  ].join("");
  const text = [
    greeting,
    "",
    "Thanks for creating an account. Please confirm your email address using this link:",
    input.verifyUrl,
    "",
    `This link is valid for ${input.expiresHours} hours and can only be used once.`,
    "",
    `${input.seller.name}${input.seller.email ? ` · ${input.seller.email}` : ""}`,
  ].join("\n");
  return {
    subject: `Verify your email — ${input.seller.name}`,
    html: renderLayout({
      title: "Verify your email address",
      preheader: "Confirm your email to complete your account.",
      bodyHtml,
      seller: input.seller,
    }),
    text,
  };
};
