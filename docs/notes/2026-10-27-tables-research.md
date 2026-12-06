# Tables research synthesis

Five studies on 2026-10-27 (existing skills, implementations, virtualization, filtering, UX and accessibility) and two more on 2026-10-28 (other engines, modern UI). This synthesis is the kept record of that research; the per-study reports, the brief, and the source clones were working notes and were not kept. What was built is in [the craft tables spec](../superpowers/specs/2026-10-28-craft-tables-playbook-design.md); each skill's PROVENANCE.md names the sources it took text from.

## Headline findings

1. **The skill ecosystem is wide but shallow.** 100+ SKILL.md copies of ~12 community TanStack skills, nearly all teaching v8. Vendor-owned: TanStack Table (Intent skills shipped in npm, MIT, best quality), AG Grid `ag-dev` (MIT), react-querybuilder (MIT). Nothing covers cross-engine detection, columns from a real backend schema, a typed query language, a diff scan, or HeroUI tables. A Lucy tables playbook fills a real gap.
2. **TanStack Table v9 (9.3.1) is current** and shadcn docs, tablecn, diceui, data-table-filters already use it. MRT and Mantine React Table pin v8. v8 code does not compile on v9. Detecting the major version is step zero, and TanStack's bundled skills (`node_modules/@tanstack/table-core/skills/`) should be read when present instead of duplicated.
3. **Best reference implementation: tablecn / diceui `data-table`** (MIT): one typed column config feeds nuqs URL parsers, the typed server query and column flags; Drizzle translation; column parity test. Defects to avoid: hardcoded `en-US` money, silent error swallowing into "No results", global facet counts, 30-day months, unescaped LIKE.
4. **Processing before rendering.** Decide client vs server first (TanStack rule; "never mix scopes"; seven-step server checklist), then pagination vs virtualization. Virtualize rows above ~50 visible rows, columns above ~12; real `<table>` with aria-hidden spacer rows keeps semantics.
5. **Query language: hand-written over library.** One canonical filter tree (groups with one join; field/operator/value) behind three views (chips, builder, typed GitHub-style text). Tokenizer plus recursive-descent parser (~300 lines, partial parses with spans for autocomplete), server re-validation against an allow-list, translation to Drizzle/Prisma with bound values. liqe is the fallback (BSD-3, throws on first error, serializer cannot round-trip quotes, uses `new Function`).
6. **UX/a11y: plain `<table>` by default**, `role="grid"` only for cell-editing apps. 12 conflicts settled (aria-sort only on sorted column, sort button in `th`, no hover-only actions, bulk bar replaces toolbar, refetch keeps rows with `aria-busy`, pagination as links).
7. **Proof material is plentiful:** ~100 candidate anti-patterns across reports (45 UX, 29 virtualization, 10 filtering, ~12 implementation, ~13 skills), many regex-detectable. They dedupe to roughly 50.

## Decisions already implied by the research (recommendations)

- Default engine for new tables in shadcn projects: TanStack v9 plus the diceui `data-table` block; data-table-filters for log/feed tables; diceui `data-grid` or AG Grid for spreadsheet editing. Never add a second engine; never add a commercial tier (AG Grid Enterprise, MUI X Pro/Premium) without asking.
- Admin tables paginate by default (page size 20, URL state, links); virtualization is a rendering choice for long pages and feeds.
- Server tables: every server-owned value in the query key, all `manual*` together, `getRowId` from backend ids, `keepPreviousData`, unique tiebreaker in ORDER BY, five distinct states.
- Money as minor units or decimal string, `Intl.NumberFormat` with app locale and currency; dates with an explicit time zone decision.
- Filter state always in the URL; server always re-validates.

## Unsourced or unverified (carry as judgment)

Payload cutoff for client vs server; page size 25 vs 20; screen-reader behaviour of spacer rows; focus survival under virtualization; `display: grid` on `<table>` dropping semantics; keyboard column resize ARIA; server-side "select all matching" request shape; MUI X and AG Grid tiers for many features; HeroUI table composition.

## Decisions (Adnan, 2026-10-27)

The numbers answer seven open questions the first round left: scope, query language, stack notes, backend recipes, TanStack Intent skills, skill shape, and multi-point cells.

1. Scope: all seven areas in the first version.
2. Query language: hand-written GitHub-style dialect over one canonical filter tree.
3. Stack notes: shadcn + TanStack v9, HeroUI (needs own research on HeroUI Table + TanStack), AG Grid. MUI X and Mantine get no note.
4. Backend recipes: ORM-agnostic rules (allow-list registry, bound values, LIKE escaping, tiebreaker), no ORM-specific code.
5. When TanStack Intent skills are installed, read them for API detail; the playbook carries decisions, UX, filtering and proof.
6. Shape: second craft playbook (tables.md + tables/), inspect gets tables checklist, reviewer and scan rules; no new tier slot.
7. Cells: Primer style. Empty cells blank, one data point per column.

## Round 2 (2026-10-28): other engines and modern UI

- **HeroUI:** v3 Table (Apache-2.0) is a styling layer over react-aria-components Table; HeroUI docs ship a TanStack v9 demo, and the engines study found a server-mode recipe (TanStack owns state, RAC owns column widths and keyboard resize). Exceptions to defaults: RAC is always `role="grid"` (with `aria-sort` and announcements built in), HeroUI defaults keyboard to `"tab"`, `Pagination.Link` is a button. Pro `DataGrid` is commercial, closed, no filtering/pagination/editing API; use only with an existing Pro licence.
- **Other engines:** nothing displaces TanStack for admin tables. react-data-grid (MIT, React 19.2+) is the free spreadsheet option. Licence traps: PrimeReact 11 now commercial with a Community tier, Handsontable commercial, KendoReact Free lacks row virtualization and server ops, LyteNyte PRO commercial. TanStack DB is a data layer, not an engine.
- **Modern UI:** a de facto shape exists (16 standards) and a buildable "modern default". It reopens two settled points: the bulk bar position (modern products float it at the bottom) and pagination-as-links under HeroUI.

## Decisions round 2 (Adnan, 2026-10-28)

8. Bulk bar floats at the bottom center (overrides the UX study's placement); text-labelled actions, Esc clears, keyboard reachable.
9. Row open: identifier is a real link to the detail page; peek sheet opt-in for triage tables, `?peek=id`, prev/next.
10. Cells read-only by default; grid mode (full grid, Enter/Esc, Review/Discard change queue) is opt-in.
11. Linear-style keyboard is an opt-in power mode; default is plain tab stops plus `/`, Esc, `?`.
12. HeroUI exception: use HeroUI Pagination with router push (URL state kept); links rule applies elsewhere.
13. Footer totals opt-in, server-computed over the filtered set, labelled.
14. AI filters opt-in, only where the project already has AI; compile to the canonical tree and show as chips.
Also adopted from the modern-ui recommendations: dividers (full grid only in grid mode), always-visible checkbox column, sentence-case headers, chips bar by default with facet sidebar for logs, exact counts when cheap.
