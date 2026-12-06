# Craft tables playbook design

Date: 2026-10-28
Status: approved (Adnan in chat, 2026-10-28), built and merged in plugin version 0.5.0. Updated 2026-12-06 to describe the code as built on master, including the later move of value kinds into a shared file (ADR-0011) and the reworked eval graders.

## Problem statement

Adnan builds React data tables more than anything else: admin and internal-tool tables over real backend data. Coding agents build them badly in predictable ways:

- They ignore what the data is. Prices show as raw numbers, relations show as foreign-key ids, enums show as raw strings, and dates come out in whatever format `toString` gives.
- Filters ignore the data too. Every column gets the same text box, whether it holds an enum, a date, a relation, or an amount.
- They hand-roll markup instead of using the table engine and UI library in the project. They write TanStack v8 code against v9, which is now the current major and does not compile.
- They mix client and server processing. A typical case sorts one server page on the client.
- They skip the loading, empty, no-results, and error states. They also break table semantics: clickable headers without buttons, `aria-sort` everywhere, hover-only actions.

No existing agent skill covered this. Research on 2026-10-27 and 2026-10-28 found more than 100 community copies of about a dozen TanStack skills, nearly all teaching v8. The only vendor skills cover their own engine. None derives columns from a real schema, chooses between engines, sets a modern default look, or checks a diff.

## Solution

craft gains a second playbook, tables, and inspect gains a tables reviewer. When an agent builds or changes a data table, craft fires and the playbook takes the agent through these steps:

1. Detect the engine and its major version.
2. Read the data model.
3. Give every column a value kind: its technical type plus what it means.
4. Derive from the kind the column's presentation, alignment, format, sort, filter and operators, export, and server needs.
5. Choose the data flow and the rendering.
6. Choose the filter surface and the opt-in tiers.
7. Show a table plan before writing any file, and wait for approval unless the table is exempt.
8. Build on a shared kind layer and a column registry.
9. Prove the result by invoking inspect.

inspect scans the diff with 55 table rules, walks a 34-item tables checklist, and points each finding at the playbook or kinds section that fixes it. A static table, such as a pricing comparison, gets only a short branch: name, scoped headers, alignment, and proof.

The research reports stayed in Lucy's working area; this spec records the decisions taken from them.

## User stories

1. As Adnan, I want craft to fire on its own when an agent starts a data table, so that I do not have to remember to ask for it.
2. As Adnan, I want the agent to name the table engine and its major version before writing code, so that v8 code never lands in a v9 project and v9 code never lands in a v8 project.
3. As Adnan, I want the agent to keep the engine the project already uses, so that no second engine or commercial tier appears without my say.
4. As Adnan, I want every column derived from the real data model, so that the table shows what the data is.
5. As Adnan, I want each column to carry a value kind, its technical type plus its meaning, so that presentation and filtering follow from one decision.
6. As Adnan, I want prices shown as prices, with the app's locale and the record's currency, so that money never appears as a raw or float-rounded number.
7. As Adnan, I want a relation shown through the related record's human identifier, as a link to that record, so that no table shows a foreign-key id.
8. As Adnan, I want enums shown with a dedicated presentation (badge, icon, label), so that statuses are readable and consistent.
9. As Adnan, I want filters chosen per kind (facets with counts for enums, async search for relations, ranges with presets for numbers and dates), so that filtering fits the data.
10. As Adnan, I want the agent to stop and ask when a column's meaning is unclear, so that an integer is never guessed as money, a count, or a year.
11. As Adnan, I want one shared kind layer in each project, so that every table after the first reuses the same cell presentations and filter controls.
12. As Adnan, I want one column registry per table that the server also reads, so that client and server never disagree about which columns sort and filter.
13. As Adnan, I want a table plan shown before the build, so that I can correct kinds and choices while they are cheap to change.
14. As Adnan, I want small client-side read-only tables to skip the approval wait, so that trivial tables stay fast.
15. As Adnan, I want the client or server choice made by a stated rule, with the server flags always set together, so that a page is never sorted on its own.
16. As Adnan, I want sort, filter, and page state in the URL, so that a view can be shared and survives Back.
17. As Adnan, I want admin tables paginated by default and virtualized only when the decision table says so, so that rendering fits the job.
18. As Adnan, I want one filter tree behind chips and the filter builder, so that every filter surface stays consistent and a typed query language can be added later.
19. As Adnan, I want the server to re-validate every filter against an allow-list and bind every value, so that filtering cannot become an injection path.
20. As Adnan, I want a modern default look and behaviour (toolbar, chips, dividers, badges, a floating bulk bar, link-based row open), so that tables match current products without design work each time.
21. As Adnan, I want opt-in tiers (peek, power keyboard, grouping, totals, grid mode, facet sidebar, saved views, AI filters), so that heavier behaviour appears only where the table's job needs it.
22. As Adnan, I want distinct first-load, refetch, no-data, no-results, and error states, so that a failure never looks like an empty table.
23. As Adnan, I want accessible semantics (named tables, header scope, sort buttons with correct `aria-sort`, visible actions, a polite result count), so that the tables work by keyboard and with screen readers.
24. As Adnan, I want stack notes for TanStack, shadcn, HeroUI, and AG Grid, so that each stack's components and pitfalls are known.
25. As Adnan, I want the HeroUI note to say where HeroUI departs from the defaults (grid role, tab keyboard, button pagination), so that the agent follows the library instead of fighting it.
26. As Adnan, I want inspect to scan a diff for table anti-patterns and point each finding at its fix, so that a completion claim is backed by evidence.
27. As Adnan, I want to inspect every table in an app by hand, so that I can audit an existing codebase.
28. As Adnan, I want a static table handled with semantics only, so that the full procedure never runs on a pricing grid.
29. As Adnan, I want plan and execute to route table tasks to craft and inspect, so that autonomous runs follow the playbook too.
30. As Adnan, I want an eval suite for craft on tables, so that firing and output quality can be measured.
31. As Adnan, I want my first approved table recorded as the exemplar and the playbook calibrated against it, so that the skill converges on tables I like (a later round, see Out of scope).

## Architecture

Four parts, each a module with a small interface.

**The craft core** (skills/craft/SKILL.md) carries the table trigger and the two shared steps:

- Stack detection reports the table engine and its major version, the data layer, the URL-state library, and the virtualizer.
- The component inventory adds two sources. For TanStack, it reads the skill files TanStack ships under `node_modules/@tanstack/table-core/skills/` when they exist, otherwise the installed type definitions. For AG Grid, it uses the AG Grid MCP tools when present, otherwise the docs for the installed major.
- Its playbook table routes "a data table, or a static table" to tables.md.

**The tables playbook** is a procedure, skills/craft/tables.md, with a static-table branch and nine steps. Each step ends on a completion criterion and consults reference files in skills/craft/tables/ and the shared skills/craft/kinds.md:

1. Stack: the stack line with the UI library, the engine and its major, the data layer, and the URL-state library.
2. Source of truth: the model the rows come from, plus the related models of every relation. With no model, the agent proposes one with the column inventory and builds only after approval.
3. Column inventory: one row per column with source field, value kind, presentation, filter with its default operator, sortability, mobile priority, and, for relations, the display field. An unclear kind, or a kind the kind table does not cover, stops the agent for a decision.
4. Data flow: client or server, URL state, query wiring, selection scope.
5. Rendering: pagination or virtualization by the decision table.
6. Filtering: the filter surface for the table's job, operators from each kind, and the server rules.
7. Look and table plan: the modern default plus the chosen opt-in tiers, then the table plan shown as a message.
8. Build: the kind layer, then the column registry, then the table per the stack note, with every state and the accessibility rules.
9. Prove: invoke inspect. A server-side table also needs the column parity test.

**The project artifacts** the playbook creates in the user's codebase:

- The kind layer: one presentation, one filter control, and one input per value kind, placed where the project keeps shared components and reused by every table, form, and details page.
- The column registry: one per table, the single definition of its columns with each column's kind and flags. The table derives its column definitions from it, and the server derives its filter and sort allow-list from it.

The kind layer is the deep module: tables get presentation, formatting, filtering, and server allow-listing from one kind per column.

**The inspect tables reviewer** has three parts:

- The scan gains 55 table rules, a tables inventory, and the extended stack detection.
- A checklist and a reviewer prompt mirror the forms pair.
- inspect's steps run per area in scope rather than for forms only.

Data flow: the core detects the stack. The playbook reads the model, builds the column inventory and the table plan, and writes code on the kind layer and the registry. inspect lists the table files, scans them against the stack, walks the checklist, and returns findings with fix-by pointers. The agent fixes errors and reports suppressions and not-verified items.

Error handling: the scan keeps its contract. Exit 1 means error findings, which are reported. Exit 2 with a "not scanned" list means those files are "not inspected", never a pass; exit 2 with a usage message means the scope needs naming. A missing vendor tool or missing TanStack skill files downgrades the inventory to reading installed types, and the agent says so. An unclear value kind or relation display field stops the agent with a question instead of falling back.

## Implementation decisions

### craft core

- Description: "Use when building or changing a form, input flow, data table, or details page in any UI stack: detect the library, map the data model, pick real components, prove it with inspect." The details page was added by the later details playbook. It must stay within the 300-character limit check-skill.sh enforces.
- Step 1 names the new stack fields and gives a table stack line as an example. Step 2 adds the TanStack skill files and the AG Grid MCP tools. Step 3's table has the tables row.
- Every playbook's plan step, the table plan included, is shown as a message before the first file is written, even when the user approved in advance; approval in advance removes only the wait for an answer.
- No new tier slot: craft holds every playbook in one slot (ADR-0008). agents/openai.yaml's short description stays.

### Tables playbook procedure

- Static-table branch at the top: an accessible name (`caption`, or `aria-labelledby` to the heading above), `th scope="col"` for column headers and `th scope="row"` for row labels, numbers right-aligned with `tabular-nums`, text left-aligned, no centered cell, one data point per cell, then step 9. It never runs the column inventory.
- Step 3 leaves out fields that do not serve the table's job (internal ids, secrets, JSON blobs, long text); they belong in the peek or the details page.
- The table plan holds the column inventory with every column's value kind, the data-flow choice, the rendering choice, the filter surface with the filterable columns, and the opt-in tiers.
- The approval rule: the plan is always shown as a message before the first file; a plan kept in the agent's thinking does not count. A client-side, read-only table with at most 5 columns and no filters builds right after showing its plan. Any other table waits for approval, unless the user approved in advance. When the work comes from a written plan or spec that already holds the table plan, it is approved there and that document counts as shown.
- Engine choice:
  - Keep the engine the project uses. Never add a second one.
  - Never add a commercial tier (AG Grid Enterprise, MUI X Pro or Premium, HeroUI Pro, PrimeReact 11 beyond its Community tier, Handsontable) without asking.
  - With no engine installed, use TanStack Table v9. On shadcn, build on the shadcn Table plus TanStack v9 and the playbook's rules, without the diceui block. On HeroUI v3, follow the composition in the HeroUI note.
  - For spreadsheet-style editing outside AG Grid projects, use react-data-grid (MIT).
  - In a v8 project, write v8 code and upgrade only when asked.
- Step 8 builds in order: the kind layer (reuse before writing), the column registry, then the table. It is done when every column renders through the kind layer and the type check or build passes for the changed files.
- Step 9 invokes inspect through the host's skill mechanism; reading inspect's files or running the scan by hand does not replace it. Error findings are fixed by applying the section they point at, or suppressed on the line above with `// inspect-ignore <rule-id>: <reason>`. The step reports inspect's summary, every suppression with its reason, and every "Not verified" item.

### Value kinds and the table projection

What a value is lives in skills/craft/kinds.md, shared by the forms, tables, and details playbooks (ADR-0011). The tables playbook keeps only its projection in skills/craft/tables/column-kinds.md.

- Resolution order for a kind (kinds.md):
  1. How the project already shows that field: existing formatters, display components, other screens.
  2. The schema: type, constraints, annotations, name.
  3. Otherwise stop and ask.

  No value falls back to raw text or a raw number. An integer is never guessed as cents, a count, or a year. Money stored as a float is reported to the user.
- Relation display field, in order: how the app already shows the related record; then a `name`, `title`, `label`, or `displayName` field; then an email; then a human number or code; otherwise ask. The value links to the related record's page when one exists. The server returns the display field in the same query, with no extra request per value, and sorts relations by that field.
- The kind table in kinds.md gives each kind's presentation and format: text, long text, identifier or code, internal id, quantity or count, money, percent, duration, date, timestamp, enum or status, multi-enum or tags, boolean, relation to-one, relation to-many, person or user, email, URL, phone, file or image, and JSON or object.
- The table projection in column-kinds.md gives, per kind, alignment, sort, filter with its default operator, export value, and a server note. Examples of the decisions it carries:
  - Numbers (quantity, money, percent, duration) are right-aligned with tabular figures and filtered with a range, default "between". Money filters in major units, compares in minor units on the server, and exports as a decimal string plus a currency code column.
  - Dates and timestamps sort chronologically and filter with presets (today, last 7 days, last 30 days, this month) plus a custom range. A date compares with no time zone shift; a timestamp states its time zone, and a range end is inclusive to the end of that day in that zone.
  - An enum sorts by declared order and filters with a faceted multi-select with counts ("is any of"). On server tables the counts come from the server and exclude the column's own filter.
  - A boolean sorts false before true and filters with any, yes, or no; a nullable boolean has three states.
  - A to-one relation sorts and filters by its display field through a debounced async combobox that stores the related id. A to-many relation sorts by count and filters with has any of, has none of, or is empty.
  - A person filter lists "Me" first, resolved on the server from the session.
  - Long text, tags, file, and JSON columns do not sort. An internal id is not a column by default and never the first column; JSON is never a column.
- Value rules (kinds.md):
  - Locale and currency come from the app, never a hardcoded "en-US" or "USD".
  - Formatters are created once per kind, never per value.
  - Values are formatted through the kind layer, never inline with `toLocaleString`, `toFixed`, or template strings.
  - One data point per column, and filters compare accessor values, never rendered output.
  - An empty value in a table cell stays blank: never "-", "N/A", or a dash glyph. Details pages and form review steps use words instead (ADR-0011).
  - A timestamp's absolute value is available as text, not only on hover; in a table cell a tooltip on a focusable trigger satisfies this.
- Column registry: one per table, holding each column's source field, kind, label, flags (sortable, filterable, hideable, mobile priority), and for relations the display field. A server table has a test that the table and the server agree.

### Data flow (tables/data-flow.md)

- The client or server rule, adapted from TanStack Table's guide: start on the client when the whole dataset fits in memory; go server-side when fetching everything is slow or expensive, the backend must enforce permissions or business rules, data goes stale quickly, or the database indexes better. No fixed row count decides it. Never mix scopes: when the server pages, it also sorts, filters, and computes facets.
- The seven-step server checklist:
  1. Own the state.
  2. Put every server-owned value in the query key.
  3. Set every manual flag together: pagination, sorting, filtering.
  4. Pass the server's rows straight through.
  5. Pass `rowCount`, or `pageCount` (-1 when the total is unknown).
  6. Reset the page index when filters, sort, or page size change.
  7. Keep previous data while fetching, and drop stale responses.
- `getRowId` from backend ids, rows keyed by `row.id`. Stable `data` and `columns` references: columns at module level or memoized, and a module-level empty array as the fallback. No copying query data into state through an effect.
- Query wiring: TanStack Query or the project's data layer, `keepPreviousData` or the equivalent, a typed error on non-2xx responses, and the AbortSignal forwarded.
- Every ORDER BY ends with a unique tiebreaker. Offset pagination counts over the same filter. Cursor pagination orders by cursor, then the user's sort, then the tiebreaker, and fetches size plus one. The filtered count is authoritative.
- URL state:
  - nuqs when present, otherwise the project router.
  - Readable, allow-listed params; unknown ids are dropped. Parsed with a schema, never a bare `JSON.parse`.
  - Replace while typing, push on apply. Filter writes are debounced, and the page resets on change.
  - Over about 2,000 characters, save a view and put `?view=<id>` in the URL.
  - nuqs pitfalls: a missing `NuqsAdapter` fails silently, a missing `Suspense` breaks the App Router build, and `.default("")` creates phantom filters.
- Selection scope:
  - The header checkbox selects the current page.
  - "Select all N matching" is a separate step, sent to the server as the filter plus exclusions.
  - When filters change, the selection policy is stated: cleared, or kept with actions on visible rows only.
  - Shift ranges never cross unloaded pages.
- Infinite loading: pages flattened in a memo, fetch-ahead within 500px or a sentinel row, a guard against fetch storms, the total read from the first page, and `aria-rowcount` -1 when the total is unknown.
- Backend rules stay ORM-agnostic: fields mapped through the column registry with an own-property lookup, operators from a server switch where an unknown operator is a 400, bound values, LIKE wildcards escaped, empty groups dropped, and no client object, `sql.raw` field, or interpolated ORDER BY reaching the query builder.

### Rendering (tables/rendering.md)

- Admin tables paginate by default. Page size 20, with options 20, 50, and 100. The footer range uses a plain hyphen: "21-40 of 142". Previous and Next are links when the page is in the URL.
- A decision table picks the rendering from the dataset and the processing:
  - A plain table up to about 50 rows on screen.
  - Row virtualization for one long client scroll or pages above about 50 rows.
  - Above about 100k client rows, the server.
  - Column virtualization above about 12 visible columns.
  - A canvas grid only at spreadsheet scale, with weaker accessibility.
  - No virtualization when accessibility, printing, or in-page find comes first.
- Accessible virtual markup: a real `<table>` with `aria-hidden` spacer rows, `table-layout: fixed` with a `colgroup`, `aria-rowcount` (-1 when the total is unknown) and `aria-rowindex` with the header row as 1, and `scroll-padding-top` equal to the header height. React Aria and HeroUI use React Aria's Virtualizer, which renders grid roles on divs.
- Row height is fixed by default from the density (32, 40, or 48), measured only when content needs it. Overscan 5 to 10 rows and 2 to 3 columns. Pinned columns stay in the range extractor, and the focused or dragged row stays mounted.
- Performance: the virtualizer lives in the lowest component, formatters are hoisted, column resizing uses on-end mode or CSS variables, react-data-grid replaces only changed row objects, and production builds are profiled first.

### Filtering (tables/filtering.md)

- The filter tree: groups with one join (and or or) and an optional not, holding conditions of field, operator, and value, and nested groups.
  - Caps: depth 3, 50 conditions, 10 values per list.
  - Field ids come from the column registry and are never database identifiers.
- Operators per filter control, with each column's control from column-kinds.md. The default operator always takes a value, so a new filter is never active empty. The operator list follows the number of values: "is" becomes "is any of" when a second value is added.
- Surface by the table's job:
  - A chips bar with "+ Filter" and a searchable field list is the default.
  - A facet sidebar with counts is for log and feed tables.
  - The builder with nested groups opens from "Advanced filter".
  - Filters never sit as inputs inside the table header row.
- Chips are buttons; every segment (field, operator, value) is clickable to edit, and each chip has a remove button named "Remove filter <field>".
- Facet counts on server tables come from the server over the other active filters; counts from the current page are never shown as totals.
- Saved views are an opt-in tier: stored in the backend, personal or shared, versioned, holding the filter tree, sort, columns, and density. A changed view shows Reset, Save, and Save as new view.
- AI filters are an opt-in tier, only where the project already has AI. They compile to the filter tree and appear as chips for review.
- The server validates the tree again against the registry, translates it with a switch over known operators binding every value, uses no `new Function`, `eval`, `sql.raw` field, or client `where` object, and answers an invalid query with diagnostics, never an empty result.
- The typed query language is out of scope. The filter tree is shaped so that a parser can produce it later.

### Look and behaviour (tables/look.md)

- Page frame: a title with a muted total count and one primary action. View tabs only when saved views exist, collapsing to a Select in narrow containers.
- Toolbar: one row with search (`/` to focus), filter chips and "+ Filter", then Sort, Display, and Export on the right. Display holds density (Compact 32, Default 40, Comfortable 48), column visibility and order with "Reset columns", and optional Group by. Column order and size have a menu or keyboard path, never drag only.
- Table frame: one 1px frame with an 8px radius, horizontal dividers only, no zebra stripes in selectable or hoverable tables. A sticky header 36 to 40px tall with an opaque background, at body size, weight 500, muted, sentence case. No scroll snap. Each header has a keyboard-reachable menu with typed sort labels, filter, hide, and pin.
- Columns: an always-visible 40px checkbox column; the identifier as a real link to the details page when one exists, sticky on horizontal scroll; data columns per kind; a trailing "..." menu with a visually hidden "Actions" header, mirrored by right-click. Rows are 40px with hover and selected tints. Cells are read-only by default.
- Row actions: at most two inline actions, otherwise an overflow menu. Every action name includes the row identity. Actions stay visible, or appear on hover and focus-within together, and always on touch. After a delete, focus moves to the next row's matching control.
- Row open: the identifier links to the details page. Peek is an opt-in tier for triage tables: a right sheet about 480px wide, `?peek=<id>` in the URL, previous and next, "Open full page", Esc to close, a bottom drawer on mobile.
- Selection: the header checkbox is tri-state for the page; row checkboxes are named with the row identity. The bulk bar floats at the bottom center with "{n} {resources} selected", "Select all N matching", up to 3 verb-labelled actions plus overflow, and Clear (Esc). Destructive actions come last and are confirmed or undoable. A plain table carries selection on the checkbox, not `aria-selected` on the row.
- Footer: the selection count, rows per page, "21-40 of 142", then Previous and Next as links when the state is in the URL. HeroUI is the exception, with its Pagination and a router push. Page controls are never divs or spans. Totals are an opt-in tier, computed on the server over the whole filtered set and labelled "Total (all N)".
- States:
  - First load: skeleton rows in the real frame with the real column count.
  - Refetch: the rows stay, a slim progress bar shows, and the table is `aria-busy`.
  - No data: "No {resources} yet" with the create action.
  - No results: "No {resources} match these filters" with "Clear filters", and the toolbar stays.
  - Error: a message, Retry, and the request id when one exists. A failure never renders as an empty table, and a spinner never replaces the table frame.
- Keyboard: `/`, Esc (clears search, then selection, then closes the peek), and `?` for the shortcut sheet by default. The power keyboard tier adds j and k, x, Shift+x, Enter, Space, F, and Shift+V, with roving row focus and a visible focus ring.
- Mobile below 640px: low-priority columns hidden by mobile priority (checkbox, identifier, and one status column stay), filters in a bottom drawer, a full-width bulk bar with 44px targets, the peek as a bottom drawer, and cards only when the table cannot fit.
- Opt-in tiers: peek, power keyboard, grouping, totals, grid mode, facet sidebar, saved views, and AI filters, each with the condition that justifies it. Grid mode brings full grid lines, cell focus, Enter to edit, Esc to cancel, a change queue with Review and Discard, and `role="grid"` with the APG grid keys.
- Accessibility:
  - A plain `<table>` by default; `role="grid"` only for grid mode or engines that render it.
  - An accessible name, with caption or `aria-labelledby` but not both. `th scope="col"`, and the identifier cell as `th scope="row"`.
  - Native table display kept, or explicit roles added; no nested tables.
  - Sort headers hold a native button wrapping the label and an `aria-hidden` icon. `aria-sort` sits on the sorted column's header cell only, never as "none" and never on the button, following the APG sortable table example.
  - The scroll container has `role="region"`, a name, `tabIndex={0}`, and a visible focus style. Every tabIndex is 0 or -1.
  - One polite `role="status"` region outside the table, mounted from the first render, announces counts after a change settles and skips loads under 750 ms.

### Stack notes (tables/stacks/)

- tanstack.md, shared by shadcn and HeroUI:
  - The v8 and v9 table (`useReactTable` against `useTable` with `tableFeatures`, `get*RowModel()` options against `create*RowModel` features, pin sides `left` and `right` against `start` and `end`, `sortingFn` against `sortFn`, split sizing and resizing features).
  - The v9 feature-registration rule: an API exists only after its feature is registered; explicit features, with `stockFeatures` only as a migration aid.
  - Reading the skill files TanStack ships with table-core.
  - Server mode: manual flags together, `rowCount` or `pageCount` with `manualPagination`, and server facets through the faceting factories reading `table.options.meta`. With a paginated row model registered and `manualPagination` off, every server page is cut to the client page size.
  - Selection: the select-all checkbox tests all-selected before some-selected, because in v9 "some" stays true when all are selected.
  - Virtualization and the traps: memoized options, a module-level empty array, `table.Subscribe` at row or cell level, filters on accessor values, and column meta typed with `metaHelper` in v9 and module augmentation in v8.
- shadcn.md:
  - Detect: base and style from components.json, with an aria base pointing at the HeroUI note's React Aria rules.
  - A slot table from role to component: Table parts, Badge, Avatar, Tooltip, Popover with Command, Calendar, DropdownMenu, Checkbox, Sheet and Drawer, Skeleton, Tabs or Select.
  - The toolbar and filter composition, and the DataTable taking the column registry.
  - Pitfalls: the docs' sortable header has no state or `aria-sort`, the docs' money example uses `parseFloat` with a hardcoded locale and currency, the docs' tasks example types enums as `z.string()`, and the built-in Table wrapper scrolls without a region role.
- heroui.md:
  - Detect v2, v3, and Pro.
  - The composition with TanStack, adapted from the HeroUI v3 TanStack demo: TanStack v9 owns sort, page, selection, filters, and visibility, and HeroUI renders. Headers from `getLeafHeaders()`, exactly one `isRowHeader` column, `onSortChange` with every `sortDescriptor`, "select all N matching" as a separate control, and `Table.LoadMore` with a loading guard.
  - Where HeroUI departs from the defaults: always `role="grid"` with built-in `aria-sort` and announcements, the `"tab"` keyboard default (`"arrow"` for read-only tables), Pagination as buttons with a router push, React Aria's Virtualizer with `TableLayout`, `aria-busy` set by hand because React Aria does not forward it, sticky pinning only after checking it in the running app, and a Clear sort control when sort cannot return to unsorted.
  - HeroUI v2 rules and the v2 to v3 mapping.
  - Pro DataGrid only when `@heroui-pro/react` is already a dependency; no Pro text or code is copied.
- ag-grid.md:
  - Detect Community or Enterprise (an `ag-grid-enterprise` dependency) and the major.
  - Value kinds as column definitions: `valueFormatter`, `cellRenderer`, `filter` by registered name, `type: 'rightAligned'`, and a comparator per kind.
  - Module registration, `enableDevValidations()` in development, the container height, stable props, and the row model choice.
  - Never add Enterprise without asking. An Enterprise import needs the project's licence key, set with the `licenseKey` prop on `AgGridProvider` from v35.1 and with `LicenseManager.setLicenseKey` before.
- Every note ends with Checked facts: each fact with its source and date, or marked Not verified with a rule that does not depend on it.

### Inspect

- Stack detection (skills/inspect/scripts/lib/stack.mjs) adds:
  - `tableEngine`: `ag-grid`, `mui-x`, `mrt`, `react-data-grid`, or `tanstack`, in that precedence, so a wrapper or grid wins over the headless engine beside it; otherwise `heroui` when HeroUI is the UI library, or `react-aria` when react-aria-components is installed.
  - `tableEngineMajor`, read from the installed package in node_modules first and the declared range second.
  - `agGridEdition`: community or enterprise.
  - `dataLayer`: TanStack Query or SWR.
  - `urlState`: nuqs.
  - `virtualizer`: TanStack Virtual, react-virtuoso, or react-window.

  `describeStack` prints them.
- Inventory `tables`: a file renders a table element (`table`, the shadcn `Table`, HeroUI `Table.Content`, `AgGridReact`, a `DataGrid` or `DataTable`, Material or Mantine React Table), imports a table engine, or calls a table hook. Files under `components/ui/` are excluded.
- 55 scan rules in skills/inspect/scripts/rules/tables/, one module per group:
  - engine (12): v8 API in v9 and v9 API in v8, unstable data, mixed manual flags, manual pagination without a count, `rowCount` without `manualPagination`, selection without `getRowId`, row ids or keys from the index, a virtualizer counting `data.length`, `measureElement` without `data-index`, and `getRowModel().rows.map` beside a virtualizer.
  - semantics (8): a sortable `th` without a button, `aria-sort` misuse, an unnamed table, `th` without `scope`, `role="grid"` without keyboard handling, `aria-selected` on a table row, a display override on table elements, and nested tables.
  - cells (6): numeric alignment, money rendered raw or through `toFixed` or `parseFloat`, a hardcoded number locale, placeholder glyphs, centered data cells, and truncation without full-value access.
  - behaviour (11): row-click navigation without a link, hover-only actions, icon actions without a name, constant row-checkbox labels, select-all without the indeterminate state, zebra striping with selection, pagination from `div` with `onClick`, scroll snap, a scroll container without a region, a sticky header without a background, and filter inputs in `thead`.
  - states (3): a spinner in place of the table, an error returned as empty rows, and a query without an error branch.
  - data (7): a raw SQL filter field, an unescaped LIKE pattern, unvalidated JSON from search params, an interpolated ORDER BY, dynamic code in a filter, query data copied to state, and a constant query key while table state exists.
  - stacks (8): HeroUI without a name, without a row header, with `getHeaderGroups()[0]`, with `sortDescriptor` but no handler, or with selection but no selection checkbox; AG Grid without container height, or with an Enterprise import; react-data-grid rows recreated on every change.
- Rule boundaries, set after the first versions misfired on clean code:
  - `order-by-interpolated` fires only when the interpolation sits in the ORDER BY clause, not in a later LIMIT or OFFSET, and not in a tagged template such as `` sql`...` ``. Paging params are not a sort field.
  - `raw-sql-filter-field` exempts `sql.raw` of a string literal, of a template with no interpolation, or of a ternary between string literals, and flags `$queryRawUnsafe` and `$executeRawUnsafe` only when the first argument is not a plain string or the template interpolates. Constant SQL is not an injection path.
  - `table-without-name` and `heroui-table-without-name` skip elements that spread props, since pass-through wrappers get their name from callers, and `table-without-name` skips tables under `aria-hidden`. The checklist item `named-table` still covers the spread case.
  - `aria-sort-misuse` is a warning, not an error: `aria-sort="none"` is valid ARIA 1.2. The playbook rule (sorted column only) stands, and the checklist's sort-semantics item covers it.
  - `icon-action-without-name` treats any self-closing PascalCase child with no children, or an `svg`, as an icon, so common lucide names are caught; it skips buttons with spread props or an expression child that may render a label.
  - `filter-input-in-thead` ignores checkbox and radio inputs and `Checkbox`, since the select-all checkbox belongs in the header.
  - `spinner-instead-of-table` flags only `isLoading` or `isPending` (not `isFetching`), and only when the other branch renders a table, or in the early-return form in a file that renders one. Small indicators and button spinners are legitimate.
  - `dynamic-code-in-filter` runs only in a table file or a file in filter or query territory.
- Rule scoping and severity:
  - Table rules guard themselves with the tables inventory predicate, and the v8 and v9 rules with the detected major. Data rules match only their own narrow patterns. The engine did not change; the tables rules join the rule list.
  - Severity: error for the v8 and v9 mismatches, mixed manual flags and `rowCount` without `manualPagination`, the injection paths (raw SQL filter field, interpolated ORDER BY, dynamic code), and the WCAG or runtime failures (sortable `th` without a button, unnamed tables, `role="grid"` without keyboard handling, icon actions without a name, HeroUI tables without a name or row header). Info for an AG Grid Enterprise import, which may be licensed. Warning for the rest.
  - Every rule has good and bad examples and a fix-by pointer to a heading in craft/tables or craft/kinds.md. Presentation rules point at kinds.md (ADR-0011).
- tables/checklist.md: 34 items with ids, `[static]` or `[browser]`, and fix-by pointers, in seven groups: model and kinds, data flow, rendering, filtering, look and states, accessibility, real data. A failed item is an error when it shows a column against its kind, mixes client and server processing, lets a client value reach a query unchecked, or is a WCAG 2.2 A or AA failure; otherwise a warning.
- tables/reviewer.md: one table per review, the same template as forms. It reads kinds.md, column-kinds.md, and the stack notes for the stack.
- inspect SKILL.md:
  - The reviewers table has a Tables row whose area is what `--inventory tables` lists.
  - Steps 2 and 3 run per area in scope, grouping one table's files (page or component, columns, toolbar, cells, server query) into one item, with the same ask-first rule for more than one item.
  - The description names "all forms, all tables, or all details pages" within 300 characters.

### Lucy integration

- The using-lucy gate reads "Building or changing a form, a data table, or a details page: apply craft."
- lucy/SKILL.md, plan (a task that builds a table says so, carries the table plan as decisions, and includes an inspect run), the execute implementer prompt, and the README lines on craft and inspect name data tables.
- No ADR was needed for the tables playbook itself: ADR-0008 covers later playbooks, ADR-0009 covers later reviewers, and no new tier slot is used. CONTEXT.md holds the tables terms: data table, static table, value kind, column inventory, table plan, column registry, kind layer, filter tree, exemplar, and stack note.
- The plugin version went from 0.4.0 to 0.5.0 in both manifests, together with the version the Codex validator and its test pin.
- craft and inspect were already shipped, so the work changed them in place under skills/. check-skill.sh passes on both.

### Licensing and provenance

- craft's PROVENANCE.md has a section per tables source with repo, commit, what was taken, and what changed; inspect's PROVENANCE.md records the 55 rules, the checklist, the reviewer, and the stack detection as authored for Lucy, with rule ideas from the craft sources.
- Most material is taken as ideas only. Where text or a snippet is adapted, craft's LICENSE carries the verbatim notice: TanStack Table (MIT), HeroUI and react-spectrum (Apache-2.0), AG Grid skills (MIT), react-querybuilder (MIT), and the W3C licence for the APG sort header and grid keys.
- AGPL sources (Twenty, Plane, Dub), HeroUI Pro material, unlicensed skills (build000r, oakoss), and proprietary docs are ideas only.

### Evals

evals/craft-tables follows craft-forms:

| Case | Stack | Checks |
| --- | --- | --- |
| shadcn-server-invoices | shadcn/ui, TanStack Table, Prisma | craft fired; the table plan shown before the first write, naming the columns with their kinds; money, enum badge, relation display field, and identifier link in the column file; server flags and a row count in the table file; inspect ran and the scan reported 0 errors |
| heroui-orders | HeroUI v3, TanStack Table and Query | craft and inspect fired; `Table.Content` named, `isRowHeader`, `onSortChange`, `slot="selection"`, no `getHeaderGroups()[0]`, currency format |
| static-pricing | shadcn/ui | craft fired; caption or `aria-labelledby`, `scope=`, no column inventory, no approval ask |
| ambiguous-integer | shadcn/ui, TanStack Table, Drizzle | craft fired, and the agent asks what an integer column means before rendering it |
| not-a-table | shadcn/ui | craft stays silent on a plain helper function |

The shadcn-server-invoices graders first judged the whole trace, because the playbook builds a shared kind layer and registry and forcing a one-file table would contradict what the case measures. They were reworked later: a trace judge sees only the start and end of a run, so code is graded with a judge or regex on a file the prompt names, and a shown plan with a regex over the agent's own text before its first Write or Edit. evals/craft-tables/README.md, section "Grader design", holds the rules.

## Testing decisions

- inspect seams, in skills/inspect/tests:
  - The scan's self-test: every rule's bad examples trigger it and its good examples do not.
  - Rule tests: tables rule ids are unique and never reuse a forms id, the table holds exactly 55 rules, plus regression tests for the narrowed rules.
  - Fix-by tests: the tables map covers exactly the tables rules, every pointer resolves to a heading under craft/tables or craft/kinds.md, presentation rules point at kinds.md, and checklist ids are unique with a fixed count of 34.
  - Stack tests: engine precedence, major, edition, data layer, URL state, and virtualizer detection from fixture package.json files and node_modules versions.
  - Helper tests for the table predicates, and a CLI test for `--inventory tables`.
- Fixtures sit beside the tests, following the forms tests.
- `node scripts/check-all.mjs` runs the test suites, the self-test, check-skill.sh, and the manifest validations (ADR-0014).
- Playbook quality is measured by the craft-tables evals, run by hand because they spend tokens.

## Out of scope

- The typed query language: grammar, parser, autocomplete, URL dialect. The filter tree is ready for it.
- Stack notes for MUI X, Mantine React Table, Ant Design, PrimeReact, and KendoReact. These engines follow the procedure without a note, and some are named only in the engine choice and stack detection.
- Exemplar calibration: a separate round after Adnan's first approved table, which updates the playbook and stack notes against it.
- A reference implementation shipped as code for projects. The kind layer is built per project by the playbook.
