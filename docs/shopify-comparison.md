# Custom Build vs Shopify — Feasibility Comparison

Date: 2026-12-16

> **Decision update (2026-12-22):** The custom TanStack + SQLite backend with
> hosted Stripe checkout is the active implementation for this demo/single
> low-volume instance. Shopify stays optional and only activates when
> `SHOPIFY_STORE_DOMAIN` and `SHOPIFY_STOREFRONT_API_TOKEN` are configured (see
> `docs/shopify.md`). The Focus6 ODBC middleware and bidirectional sync remain
> deferred until database access is provided. This document is retained as the
> original feasibility comparison.

## 1. Context

- Store: Al Doha General Trading (Dubai) — 4x4 / automotive accessories, B2B-leaning trade customers plus retail.
- Mandatory requirement: real-time bidirectional stock sync with **Focus v6.0130 ODBC** (on-premise Windows ERP).
- Existing asset: custom TanStack Start storefront already partially built and being completed in this project.
- Hosting preference (chosen earlier): Node / VPS / Docker.

## 2. Comparison

| Dimension | Custom build (current path) | Shopify (Headless or online store) |
|-----------|-----------------------------|-------------------------------------|
| **Recurring cost** | VPS + domain ~$20–60/mo; Stripe fees 2.9% + AED 1 (UAE cards ~2.9%+); no platform fee | Basic $39/mo, Grow $105/mo, Advanced $399/mo (approx, billed annually) + payment processing fees (2.9%+ online, extra for third-party gateways) + paid apps ($20–200/mo each for ERP sync, returns) |
| **Build effort (est.)** | Already ~60% of storefront built; remaining features (auth, admin, offers, returns, hero carousel) ≈ several weeks of remaining work using the roadmap | Storefront setup 1–2 weeks; but Focus6 ODBC sync still requires a custom middleware app and a private/Shopify app ($2k–10k+ or open-source ERP connectors that rarely support Focus6 ODBC), plus theme/UX work and data migration |
| **Focus6 bidirectional sync** | Direct: our own outbox + on-prem ODBC bridge; full control of conflict rules and real-time writes | Must be built anyway as an external middleware calling Shopify Admin API; rate limits on Admin API; webhooks inventory_levels/update; harder to push adjustments back to Focus6 reliably; no native Focus6 connector |
| **Payments & PCI** | Stripe Checkout SAQ-A, same fee structure | Shopify Payments not available for UAE merchants in all cases (third-party gateways add ~2%); PCI handled by Shopify |
| **Promotions engine** | Fully custom: discount codes, bundles, tiers, flash sales, no app fees | Native codes, automatic discounts, some BXGY; tiered/bundles/flash-sale scheduling usually require paid apps |
| **Returns / refunds / disputes** | Custom workflow tied to Focus6 restock and ledger | Native returns/refunds and disputes; partial refunds included; custom ERP restock hooks via app |
| **Admin & RBAC** | Built to spec (warehouse/support/manager/admin) | Shopify admin has staff permissions but limited custom roles; deep custom workflows need apps or custom admin app |
| **B2B / trade features** | Custom pricing, quotes, trade accounts possible | Shopify B2B is on Plus ($2k+/mo) tier; basic stores need apps |
| **Maintainability** | You own the code; single stack (TS); updates are yours to manage | Platform upgrades handled; app sprawl and theme/app conflicts; vendor lock-in; export limits |
| **Scalability** | Fine to tens of thousands of orders/year on a single VPS; needs scaling work beyond that | Excellent built-in scaling and CDN |
| **Time to launch** | Longer (remaining phases) | Faster storefront launch, but ERP integration risk offsets the gain |

## 3. Cost summary (indicative, 3-year)

| | Custom build | Shopify (Grow + ERP middleware + apps) |
|---|---|---|
| Platform | ~$1,500–2,500 hosting/ops over 3 yrs | ~$3,800 Grow subscription + ~$1,500–7,000 apps + 0.5–2% extra gateway fees |
| Integration | Included in roadmap | Focus6 ODBC middleware build + ongoing maintenance ($3k–10k+) |
| Development | Remaining phases in-house | Theme + apps + custom middleware + migration |
| Ownership | Full source, data in your SQLite database | Data lives on Shopify; export friction |

## 4. Recommendation

**Continue with the custom build.** Reasons:
1. The hard requirement — real-time bidirectional Focus6 ODBC sync — requires custom middleware in either scenario, so Shopify does not remove the main engineering risk.
2. The storefront and secure checkout foundation already exist in this repo.
3. The requested promotion engine, RBAC admin modules and trade features map directly to custom requirements that would otherwise be assembled from several paid Shopify apps.
4. No monthly platform fee or vendor lock-in; hosting matches the chosen Node/VPS strategy.

**When Shopify would be better:** if you need a public retail store live within days with minimal engineering, are willing to pay monthly fees and app costs, can tolerate batch/15-minute-delayed ERP sync instead of real-time, and do not need custom RBAC/B2B pricing in the near term.

## 5. Approval required

Per your instruction, nothing Shopify-related has been implemented. If you want to proceed with a Shopify-connected implementation (or a hybrid, e.g. Shopify as headless commerce backend), reply with explicit approval and the chosen scope. Until then the custom build roadmap continues.
