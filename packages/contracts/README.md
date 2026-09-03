# @sunaar/contracts

Shared runtime validation and TypeScript contracts for the Sunaar storefront,
admin application, and API. Import public members from `@sunaar/contracts`.

All client request schemas are strict. Product prices, checkout totals, stock,
payment state, and fulfilment state are server-authoritative. Webhook schemas
validate shape only; handlers must authenticate the raw request signature before
parsing or applying an event.

`OPENAPI_COMPONENT_SCHEMAS` exposes stable component names for an OpenAPI/JSON
Schema adapter, while `API_PATHS` provides templated paths and
`apiPathBuilders` produces safely encoded concrete paths.
