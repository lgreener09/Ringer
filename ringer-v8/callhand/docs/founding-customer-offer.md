# RINGER founding-customer offer

Approved December 23, 2026. First ten distinct plumbing businesses across all tiers, for the first six paid monthly billing periods. Prices in CAD, before applicable tax; standard rates thereafter.

| Tier | Regular | Founding | Monthly discount | Minutes |
|---|---:|---:|---:|---:|
| Starter | 79 | 59 | 20 | 100 |
| Pro | 249 | 199 | 50 | 500 |
| Crew | 499 | 399 | 100 | 1200 |

Overage rates are unchanged. Do not discount metered overage items.

## Sandbox coupon configuration verified

- ringer_founder_starter_6mo_v1
- ringer_founder_pro_6mo_v1
- ringer_founder_crew_6mo_v1

Each is a six-month fixed CAD discount restricted to its own base product; each has a defensive maximum of ten redemptions. These coupons are sandbox-only and must never be used in production. The older unused RINGER Pro launch coupon is not part of this campaign.

## Eligibility and release gate

The limit of ten is **shared across plans**, not ten per plan. Until an atomic eligibility/reservation mechanism exists, only the founder may manually approve a specific distinct business against a single shared list of ten slots; do not create a public promotion code or allow customers to choose arbitrary coupon IDs in a checkout request. Count shops once, record the plan and approval, and verify the discount is applied only to the correct base product. No discount renewals or extensions promised.

Before enabling any live discounts:
- Confirm the regular live CAD catalog and overage meter; confirm applicable sales tax and disclosure.
- Create equivalent product-restricted coupons in the authorized live account only after sandbox checkout and webhook tests.
- Test six discounted monthly invoices and the seventh at the regular price, overage unaffected, cancellation and retries, incorrect tier, repeated signup and the eleventh-business denial.
- Show the full post-discount recurring amount to the customer before payment.
- Avoid starting any subscription without customer authorization.

No checkout session, subscription, or live charge was created during sandbox configuration.
