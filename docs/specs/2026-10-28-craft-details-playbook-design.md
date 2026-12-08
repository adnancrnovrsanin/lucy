# Craft details playbook design

Date: 2026-10-28
Status: shipped in plugin version 0.6.0 on 2026-10-28. The original spec was lost; this document was written on 2026-12-07 from the code on master and describes the code as built, including the fixes that followed (the Next.js retry gate, the narrowed rules, and the reworked eval graders).

Decision records: ADR-0008 (craft), ADR-0009 (inspect), ADR-0011 (value kinds), ADR-0014 (repo checks), ADR-0022 (scan precision). Glossary: CONTEXT.md.

## Problem statement

The page for one record, opened from a table row or a link, is the third area where coding agents fail the same way every time. The defects that the details reviewer's rules were written against, found in admin kits, starters, and shipped apps:

- The view page is the edit form. The record is shown in its create form, or in disabled and read-only inputs, which are low contrast, skipped by keyboard, and look editable.
- States collapse. A record guard returns null, so the page is blank while loading and stays blank on failure. A loading view is the only fallback, so a failed fetch loads forever. Every error becomes "not found", so an outage or an expired session tells the user the record does not exist.
- Values ignore what they are. A related record shows as its foreign-key id, dates are formatted inline with `toLocaleString`, and badge colours come from record data.
- Structure is missing. The record name is not the page's `h1`, the title is only the resource label, and label and value pairs are divs and spans that assistive technology cannot pair.
- Navigation forgets where the user came from. Back calls `history.back()`, the list link drops the filters and sort, and a peek lives in component state, so it cannot be linked or reloaded.
- Data code is a version behind or races. The record is fetched in `useEffect`, a loader catches the fetch with a no-op, a 404 is retried for seconds of backoff, and code calls APIs that the installed TanStack Query, Next.js, or React Router deprecates or removed.

A details page also shows the same values as the forms and tables playbooks: a price, a status, a relation, a date. Three ideas of what a value is would let one app show the same field three ways (ADR-0011).

## Solution

craft gains a third playbook, details, and inspect gains a details reviewer. When an agent builds or changes the page for one record, craft fires and the playbook takes the agent through a gate and ten steps:

0. Is this a details page: viewing and editing are separate surfaces.
1. Stack, with the router and the data layer at their installed versions.
2. Source of truth: the record's model, related models, permissions, activity source, soft delete, and versioning.
3. Record inventory: one row per field with its value kind, group, placement, edit surface, and empty-value words.
4. Page kind and surfaces.
5. Sections, related records, and activity.
6. States and permissions.
7. Editing.
8. Page plan, shown before any file is written.
9. Build on the details shell and a query factory.
10. Prove the result by invoking inspect.

inspect scans the diff with 68 details rules, walks a 49-item details checklist, and points each finding at the playbook, router note, stack note, or kinds section that fixes it. Native screens on Expo Router and HeroUI Native follow the same procedure, with their own rules and checklist items.

## User stories

1. As Adnan, I want craft to fire on its own when an agent starts a details page, show page, record page, or peek, so that I do not have to ask for it.
2. As Adnan, I want the view page never to be the edit form or a stack of disabled inputs, so that reading a record does not mean facing editable fields.
3. As Adnan, I want the agent to name the router and the data layer with their versions before writing code, so that it writes `queryClient.query()` on TanStack Query 5.105, `react-router` on React Router 8, and the `retry` prop on Next.js 16.3.
4. As Adnan, I want every field derived from the real record model and given a value kind from the shared kinds file, so that a details page shows a value the way the app's tables and forms do.
5. As Adnan, I want the agent to stop and ask when a field's meaning is unclear, so that an integer is never guessed as money, a count, a year, or a status.
6. As Adnan, I want relations shown by the related record's display field as a link, so that no details page shows a foreign-key id.
7. As Adnan, I want empty values shown as words ("Unassigned", "Not provided"), so that a blank never reads as a missing render.
8. As Adnan, I want the page kind (work item, hub record, transaction, reference row) chosen first, so that the layout follows what the record is.
9. As Adnan, I want sections by default and tabs only for a hub record with 4 or more related collections, so that tabs do not hide where content lives.
10. As Adnan, I want every related collection to have its own query, a short preview, and "View all (N)" to the filtered list, so that one slow collection does not hold up the page.
11. As Adnan, I want loading, not found, no access, deleted or archived, error, and ready rendered in a fixed order, so that a failure never looks like a blank page or an endless skeleton.
12. As Adnan, I want not found decided from a 404 only, so that an outage never tells the user the record does not exist.
13. As Adnan, I want each section to fail alone with its own Retry, so that one broken query does not take down the page.
14. As Adnan, I want each field's edit surface chosen by scope (inline, picker, section, edit route), with one save button that is never disabled, so that editing stays predictable.
15. As Adnan, I want a versioned record to send its version and handle a conflict, so that a second editor never silently overwrites the first.
16. As Adnan, I want the peek to be the same component as the full page at `?peek=<id>`, so that reload and share reopen it.
17. As Adnan, I want Back to be a real link that keeps the list's query string, so that the filters, sort, and page survive.
18. As Adnan, I want one `queryOptions` factory per record type shared by the loader, the prefetch, the list seeding, and the component, so that no inline key drifts from the one the component reads.
19. As Adnan, I want a page plan shown before the build, so that I can correct kinds, surfaces, and states while they are cheap to change.
20. As Adnan, I want a small read-only reference-row page to skip the approval wait, so that trivial pages stay fast.
21. As Adnan, I want router notes for Next.js, TanStack Router, React Router, and Expo Router, so that each router's not-found, error, peek, and title APIs are known.
22. As Adnan, I want stack notes for shadcn/ui, HeroUI, HeroUI Native, react-admin, and refine, so that each library's parts and defects are known.
23. As Adnan, I want inspect to scan a diff for details-page anti-patterns and point each finding at its fix, so that a completion claim is backed by evidence.
24. As Adnan, I want to inspect every details page in an app by hand, so that I can audit an existing codebase.
25. As Adnan, I want plan, execute, verify, and review-changes to route details pages to craft and inspect, so that autonomous runs follow the playbook too.
26. As Adnan, I want an eval suite for craft on details pages, so that firing and output quality can be measured.

## Architecture

Four parts, each a module with a small interface.

**The craft core** (skills/craft/SKILL.md):

- The description names "details page" among its triggers: "Use when building or changing a form, input flow, data table, or details page in any UI stack: detect the library, map the data model, pick real components, prove it with inspect."
- Stack detection reports the router with its major version, and the data layer with its version.
- The component inventory adds routers: the documentation for the installed major, the installed type definitions for TanStack Router and React Router, and the docs for the installed SDK for Expo Router.
- The playbook table routes "the page for one record: a details page, show page, record page, or its peek" to details.md.

**The details playbook** is a procedure, skills/craft/details.md, with a gate and ten steps. Each step ends on a completion criterion and consults reference files in skills/craft/details/ and the shared skills/craft/kinds.md:

- References: anatomy.md, states.md, data.md, editing.md, navigation.md, and activity.md.
- Router notes in details/routers/: next.md, tanstack-router.md, react-router.md, and expo-router.md. The agent reads the note for the stack's router before step 9.
- Stack notes in details/stacks/: shadcn.md, heroui.md, heroui-native.md, react-admin.md (also shadcn-admin-kit), and refine.md. Other stacks follow the procedure without a note.

**The project artifacts** the playbook creates in the user's codebase:

- The details shell: the project's shared details parts (header, highlights, field group, section, related preview, activity, state views), kept where the project keeps shared components and reused by every details page.
- One query factory per record type: a `queryOptions` factory used by the loader, the prefetch, the list seeding, and the component.
- The kind layer from ADR-0011, reused rather than rebuilt: every field renders through it.

The details shell and the query factory are the deep modules: every details page gets its layout, states, and data wiring from them.

**The inspect details reviewer** has three parts:

- The scan gains 68 details rules, a details inventory, and router and TanStack Query version detection.
- A checklist and a reviewer prompt mirror the forms and tables pairs.
- inspect's steps group one details page's files into one item.

Data flow: the core detects the stack, including the router. The playbook reads the model, builds the record inventory and the page plan, and writes code on the details shell, the query factory, and the kind layer. inspect lists the details files, scans them against the stack, walks the checklist, and returns findings with fix-by pointers. The agent fixes errors and reports suppressions and not-verified items.

Error handling: the scan keeps its contract. Exit 1 means error findings, which are reported. Exit 2 with a "not scanned" list means those files are "not inspected", never a pass; exit 2 with a usage message means the scope needs naming. An unclear value kind or a missing model stops the agent with a question or a proposed model instead of a fallback.

## Implementation decisions

### craft core

- The description must stay within the 300-character limit check-skill.sh enforces (ADR-0008).
- Step 1 lists the router with its major version and the data layer among the stack fields, with "shadcn on Radix, Next 16, TanStack Query 5.105, nuqs, web" as the details example.
- Step 2 adds routers to the vendor sources; step 3's table has the details row.
- Every playbook's plan step, the page plan included, is shown as a message before the first file is written, even when the user approved in advance; approval in advance removes only the wait for an answer. A plan worked out only in the agent's thinking does not count.
- No new tier slot: craft holds every playbook in one slot (ADR-0008).

### Details playbook procedure

- The gate, "Is this a details page": a create flow and bulk edit belong to the forms playbook; finding records and analysis belong to the tables playbook or a dashboard. The page that shows a record is never the edit form and never a stack of disabled inputs. Done when the agent can name the record type and say the page shows one record.
- Step 1, stack: the stack line names the UI library, the router with its major, the data layer with its version, and the URL-state library. Code is written for the installed versions.
- Step 2, source of truth: the record's model (shared schema, database schema or migrations, server DTOs or validators, OpenAPI or GraphQL, the TypeScript type), every related model with its display field, where permissions come from (per record and per action), where activity or audit events come from, whether the backend soft-deletes, and whether records carry a version or ETag. Each item names a file or "none". With no model, the agent proposes one with the record inventory and builds only after approval.
- Step 3, record inventory: one row per field with field, value kind, group, placement (header, highlights, section, rail, or More fields), edit surface, and empty-value words. Groups mirror the create form. Internal ids and secrets are left out; on a developer record they go to the Inspect section. An unclear kind stops the agent. Above about 15 fields, empty fields go to More fields.
- Step 4, page kind and surfaces: the full page is canonical and has its own route. A peek is added when the record opens from a list or table, as the same component at `?peek=<id>`. A split view only for queue work; a modal only for confirmations.
- Step 5: `h2` sections by default; tabs only for a hub record with 4 or more independent related collections, Overview first. Each related collection has its own query, a preview of 5 to 10 rows, and "View all (N)" to the filtered list, and its table is built with the tables playbook. Activity is decided yes or no with its event kinds and source. A developer record gets the Inspect section.
- Step 6: the state table is filled for the page and for each section, and each action gets its permission and whether it is hidden or disabled with a reason, once for the app.
- Step 7: each field gets its edit surface; delete gets its severity; a versioned backend gets conflict handling. Edit routes and drawer forms are built with the forms playbook.
- Step 8, the page plan: the record inventory with every field's value kind, page kind, surfaces, sections or tabs, related records, activity, states, permissions, and edit surfaces.
- The approval rule: the plan is always shown as a message before the first file. A reference-row page that is read-only, has about 6 fields or fewer, and has no tabs and no activity builds right after showing its plan. Any other page waits for approval, unless the user approved in advance. When the work comes from a written plan or spec that already holds the page plan, it is approved there and that document counts as shown.
- Step 9 builds in order: the details shell (reuse before writing), the query factory and mutations, the route per the router note (loader, states, title, focus), the page inside the shell, then the peek as the same component. Done when every field renders through the kind layer and the shell, and the type check or build passes for the changed files.
- Step 10 invokes inspect through the host's skill mechanism; reading inspect's files or running scan.mjs by hand does not replace it. When the project has MSW or Playwright, the step adds a test per state: 404, 403, a 500 in one section, Back keeping the list's filters, and Escape closing the peek with focus back on the row. Error findings are fixed by applying the section they point at, or suppressed on the line above with `// inspect-ignore <rule-id>: <reason>`. Done when inspect reports no error findings, its scan counted the page's files, and every checklist item is checked. The step reports inspect's summary, every suppression with its reason, and every "Not verified" item.

### Value kinds and the details projection

What a value is lives in skills/craft/kinds.md, shared by the forms, tables, and details playbooks (ADR-0011). The details projection is placement, in details/anatomy.md.

- Resolution order: how the project already shows the field, then the schema, otherwise stop and ask. An integer could be cents, a count, or a year; it is never guessed.
- Relations show the display field as a link to the related record's page; the server returns the display field in the same query.
- Tags show all their badges in a details field group. A to-many relation with more than a handful of items becomes a related-records section.
- JSON is shown only in the Inspect section of a details page, never inline.
- Empty values on a details page are words: field-specific words first ("No milestone", "Unassigned", "None yet"), otherwise "Not provided" for a field and "None" for a collection. An "Add <field>" link replaces them when the viewer may edit. Table cells stay blank instead (ADR-0011).
- Identifiers have a copy action with a stable accessible name ("Copy order ID") and an announced "Copied".

### Anatomy (details/anatomy.md)

- Page kinds:

  | Kind | Examples | Layout |
  | --- | --- | --- |
  | Work item | issue, ticket, task, deployment | One scroll: header, body, properties rail, activity at the end |
  | Hub record | customer, company, account, user | Header and highlights, then tabs with Overview first when there are 4 or more independent related collections, otherwise sections |
  | Transaction | order, invoice, payment | Header with status, line items as a table, a rail for the parties and payment, a timeline |
  | Reference row | tag, currency, setting | A light page or only a peek |

- Header: exactly one `h1`, the record's display name, with the type label above it. Status is a badge with text. Copy id and copy link sit in the header. One visible primary action and about 3 visible actions; the rest in an overflow menu, with the destructive action last and plain, and danger styling only in its confirm. Header actions act on the whole record and are disabled until it loads. Fallback names are "(Unnamed <type>)" and, on create, "New <type>". `document.title` is `<record> - <type> - <app>`, set through the framework's title API, with a type-only title while loading.
- Highlights: 3 to 6 key facts under the title, not repeated in a field group.
- Layout: a main column and a rail of about 2/3 and 1/3; the rail responds to its container and stacks when narrow. One component tree for all widths, because a separate mobile tree lets fixes land in one version and drift from the other. Every details page uses the same skeleton from the details shell.
- Field groups: `dl > div > dt + dd`, one list per group under an `h2`, with a fixed-width label column. A value is formatted through the kind layer. A read-only value is text, never a disabled input. Above about 15 fields, empty fields gather under one "More fields" disclosure. Row actions ("Change email") sit in a trailing `dd` with visually hidden context.
- Sections and tabs: sections first, with an in-page table of contents above about 4 sections. Tabs number 2 to 7 with Overview first, are never disabled and never hidden at a zero count, and repeat their label as a heading in the panel. Tab state lives in `?tab=` through a literal parser with replace history and stable slugs, controlled by `value`. Tabs that are routes are links in a `nav` with `aria-current="page"`. Panels that fetch use manual activation.
- Related records: own query each, mounted when visible; a 5 to 10 row preview with "View all (N)"; up to about 100 rows inline with "More". Inside a peek, related tables page locally rather than in the URL. An empty collection shows an empty state with its create action; a failed one shows its own error and Retry.
- Inspect section: developer records (API objects, users, webhooks, deployments, payments) may add raw JSON and the record's logs and events, each loaded on demand and never shown without the permission.
- Accessibility: one `h1`, `h2` per section, `h3` below; status as text; icon-only buttons named with the record; copy feedback through `role="status"`; sticky headers with `scroll-padding-top`.

### States (details/states.md)

- Early returns in a fixed order: loading, not found, no access, deleted or archived, error, ready. The header, actions, and sections render only once the record exists. Never `return null`, never a loading view as the only fallback, and the error check never after a `!data` check.
- The state table:

  | State | Shows | Status |
  | --- | --- | --- |
  | Loading | A skeleton in the page's shape; nothing under about 1 second; `aria-busy` on the region, always reset | none |
  | Not found | Its own `h1` and title, "<Type> not found", no id echo, a link back to the list | 404 |
  | No access | The not-found view by default; "You don't have access to this <type>" only when the viewer already knows the record exists; never the record's name | 404, or 403 in the second case |
  | Deleted or archived | "This <type> was deleted" or "archived", with who and when if the viewer may know, and restore when allowed; archived is read-only | 410 when deletion is permanent, else 200 with a state |
  | Error | Plain words, Retry, and whether unsaved input was kept | 5xx |
  | Ready | The page | 200 |

- Not found is decided from the 404 status, never from any error. 401, 403, 404, and 410 are not retried.
- Archived records show a banner and swap Archive and Edit for Unarchive. Hard delete is offered only from the archived state, where the backend works that way.
- A route-level boundary handles a failed record with Retry; a failed mutation keeps the input and focuses the message.
- Section isolation: each related section and the activity feed fail alone inside their own error boundary, with their own message and Retry. A failed fetch never shows as a generic empty state. At most about 5 outage messages per page.
- Loading timing: nothing under 1 second, an indeterminate indicator from 1 to 3 seconds, a determinate one from 3 to 10, the background above 10. Skeletons follow the read, not the save. A record seeded from the list cache renders at once and revalidates.
- Stale and locked: another user's change while this user edits shows "Updated by <name>. Reload" instead of replacing the form; a locked record shows a banner in place of its edit controls.

### Data (details/data.md)

- One TanStack Query 5 `queryOptions` factory per record type (5.105 or later), used by the loader, the prefetch, the list seeding, and the component. Detail keys are `['orders', 'detail', id]` and list keys `['orders', 'list', filters]`, so the `['orders']` prefix reaches both. A key is never repeated inline.
- TanStack Query 5.105 deprecates `prefetchQuery`, `ensureQueryData`, and `fetchQuery`, so the record loads with `await queryClient.query(orderQuery(id))`, with no `.catch`, so the router's not-found and error boundaries fire. Where `ensureQueryData` was used, `query()` with `staleTime: 'static'` replaces it. The component reads with `useSuspenseQuery`, or `useQuery` where the screen renders its own states. The fetched record's id is asserted against the route id.
- Seeding from the list: `initialData` with `initialDataUpdatedAt` when the row is the full record, `placeholderData` with skeletons for missing fields when it is partial. Row links prefetch on hover and focus.
- Related data: each section is its own component with its own query, so suspense queries run side by side, and a relation is fetched when its tab or section mounts.
- Retries: none for 401, 403, 404, and 410, because three retries of a 404 cost about 7 seconds before the not-found state shows. The default backoff stays for 5xx and network errors.
- Mutations: a change shown in one place is optimistic through `mutation.variables`; a change shown in several places is optimistic through the cache, with `cancelQueries`, a snapshot, and a restore in `onError`. `onSettled` returns the invalidation of the record type's prefix, so the detail and the lists refresh. Cache updates are immutable, and a field has one optimistic layer: `useOptimistic` or the query cache, never both.
- Freshness: `refetchOnWindowFocus` on with a `staleTime` of about 30 to 60 seconds. A server event for the record invalidates its detail key, or shows the stale banner while the user has unsaved edits.

### Editing (details/editing.md)

- Choosing the surface:

  | Scope | Surface |
  | --- | --- |
  | One or two low-risk fields | Inline edit per field |
  | A status, assignee, priority, labels, or owner | A picker that commits on select |
  | A field group | Section edit, or a drawer that is a nested route closing back to the page with its query string |
  | Long, multi-section, or side-effect edits | A separate edit route built with the forms playbook |

- One edit mode is open at a time, and display and edit layouts match so nothing moves when edit opens.
- Inline edit: a real "Edit <field>" button, focus into the field, Enter saves a single-line field, Escape cancels, focus returns to the button. The editor remounts on a record-version counter, not on the id.
- Pickers commit optimistically with an undo toast, roll back on failure, and land in the activity feed.
- Explicit save for free text and field groups: one save button per page, never disabled or hidden (validate on submit instead), Cancel restores, no autosave for text, checkbox groups, radios, or native selects. Leaving with changes asks "Save changes", "Discard changes and leave page", or stay.
- Conflicts: a versioned backend gets `If-Match` with the ETag or the version field. A 412, or a 409 when the version travels in the body, refetches, keeps the draft, and shows a banner with "Review changes" and "Overwrite". No silent retry.
- Delete by severity: archive or soft delete with undo where the backend allows it; otherwise a specific confirm that names what breaks, with initial focus on Cancel; typing the name only for a cascading delete. Afterwards the list opens with its query string kept, and the result is announced.

### Navigation and activity (details/navigation.md, details/activity.md)

- Peek: the details component in a side sheet (from tables and lists) or a centered modal (from galleries and calendars), at `?peek=<id>` with replace semantics through the URL-state library, so reload and share reopen it. Its header has expand to full page, copy link, prev and next with "N of M", and close. Escape closes it unless a nested popup is open, and focus returns to the row. On narrow screens the peek becomes the full page. Router masking or Next intercepting routes only when the peek needs a path URL.
- Split view for queue work only, stacking below about 768px. A modal only for confirmations and short tasks, never to show the record.
- Breadcrumbs in hierarchical apps or a back link in linear flows, never both. The list link is a real `<a href>` carrying the list's query string, from `?from=` validated as a same-origin relative path (starts with `/`, not `//`) or rebuilt from the list's URL parsers. Never `history.back()`, because a page opened from a link or a new tab would leave the app.
- Prev and next come from the cached list query for the same filter and sort, load the next list page at an edge, and hide with no cached list. Keys j and k or the arrows, inside `startTransition`.
- After a route change, focus moves to the record's `h1` once the data has resolved. Next.js announces route changes; React Router and TanStack Router get a polite live region.
- View transitions use React's `<ViewTransition>` (React 19.3), never also `document.startViewTransition`, and honour reduced motion.
- Activity: an `h2` "Activity" and an `ol`, newest first, with comments and system events in one feed. Each item has actor, verb, object, old and new values, and a `time` element; relative under about 7 days, absolute beyond, always absolute with the time zone in audit views. A type filter above about 3 event kinds, announced through `role="status"`. "Show N more" instead of infinite scroll; `role="feed"` only when the feed truly loads on scroll.

### Router notes (details/routers/)

Each note covers route files, not found and forbidden, errors, data, peek routes, title, and pitfalls for one router.

- next.md (Next.js 16 App Router): `page.tsx`, `loading.tsx`, `error.tsx`, and `not-found.tsx` per `[id]` route; `params` is a Promise. `notFound()` is called, not returned, and kept out of `try` unless the `catch` calls `unstable_rethrow`. `forbidden()` and `unauthorized()` need `experimental.authInterrupts`. Once `loading.tsx` streams these calls keep status 200 with `noindex`, which internal admin pages accept. `error.tsx` calls `retry()` (Next.js 16.3 or later), since `reset()` only clears state. Server prefetch with `HydrationBoundary`, `shouldRedactErrors: () => false`, and pending-query dehydration; a project with no query client gets one in the query-factory step, and a read-only page still loads through the factory. The peek is `?peek=<id>` through nuqs by default, or a parallel `@modal` slot with an intercepting route and a `default.tsx`. Titles come from `generateMetadata` and a root `title.template`.
- tanstack-router.md (TanStack Router 1 with TanStack Query): `createFileRoute`, `validateSearch` with a Standard Schema whose fields end in `.catch()`, `notFound()` thrown in the loader, `defaultNotFoundComponent` on the router, an `errorComponent` that resets the query boundary and invalidates the router, `defaultPreload: 'intent'` with `defaultPreloadStaleTime: 0`, route masking with `unmaskOnReload: true` for a path peek, `head` for titles, and `scrollRestoration: true` on the router instead of the deprecated component.
- react-router.md (React Router 8, framework or data mode): imports from `react-router`, since `react-router-dom` is gone in 8; a loader that throws `data('Not Found', { status: 404 })`; an `ErrorBoundary` that branches on `isRouteErrorResponse`; `<Link mask>` for a path peek, which works in SPA mode only; `meta` from `loaderData`; focus management and an announcer added by hand; React's `<ViewTransition>` around `<Outlet />` instead of the deprecated router view-transition APIs.
- expo-router.md (Expo Router on SDK 58 with React Native 0.88): `useLocalSearchParams<{ id: string }>()`, since the global hook re-renders every mounted stack screen; the screen renders loading, not found, no access, and error from the query, because native has no server 404; an exported `ErrorBoundary({ error, retry })`; a `formSheet` route as the peek, with title and actions in the content on Android; the title through `<Stack.Screen options>` with a type-only title while loading.

### Stack notes (details/stacks/)

- shadcn.md: `Sheet` with `SheetTitle` for the peek, `Tabs` controlled by nuqs, `DropdownMenu` for overflow, `AlertDialog` for confirms, `Badge` plus text, `Skeleton`, and a built `dl` grid, since shadcn has no description list. Pitfalls: `SheetContent` without `SheetTitle`, `Tabs defaultValue` read from the URL, and icon buttons without `aria-label`.
- heroui.md (HeroUI v3): the peek is the Pro `Sheet` only after asking, since Pro is commercial; otherwise the open-source `Modal` styled as a side panel or the project's own sheet. `Tabs` bound to the URL, tab routes given an `href`. No `DescriptionList` or `Timeline` exists, so both are built.
- heroui-native.md (heroui-native 1.x): `ListGroup`, `Card`, `Separator` (there is no `Divider`), `Chip`, `Alert`, `Skeleton`; a form-sheet route as the peek rather than `BottomSheet`, which is not addressable. A read-only row is one focus stop with `accessibilityLabel={`${label}: ${value}`}`; a chevron only on rows that navigate; `Typography.Heading` for section titles. `Stack.Toolbar` menus for header actions, confirms whose button text is the verb because the destructive style is iOS only, undo toasts of 8000 ms with an announcement. `focusManager` and `onlineManager` wired once; `useFocusEffect(useCallback(...))`. Pitfalls include `allowFontScaling={false}`, the deprecated `setAccessibilityFocus`, `estimatedItemSize` on FlashList 2, and a FlatList inside a ScrollView.
- react-admin.md (react-admin and shadcn-admin-kit): the default `ShowView` renders `null` while pending and redirects to "not found" on every error, and `useShowController` redirects on any error, so the state views are rendered by hand with 404 and 403 mapped first. Tabs get a `path` slug, `RecordField` is wrapped in a `dl`, and the record name replaces the built-in `h2` title as the `h1`.
- refine.md: `useShow`, `setShowId` for a peek, `useCan` per action with the reason shown on a focusable trigger and one `hideIfUnauthorized` policy. Pitfalls: a title that is only the resource label, `data ? content : <Loading />` loading forever on error, inferencer output with raw ids, and delete navigation that drops the list's query string.

### Inspect

- Stack detection (skills/inspect/scripts/lib/stack.mjs) adds:
  - `router`, `routerPackage`, `routerMajor`, and `routerMinor`, in the precedence `expo-router`, `next`, `@tanstack/react-router`, `react-router`, `react-router-dom`, so Expo Router wins over the React Navigation it sits on. Versions are read from node_modules first and the declared range second.
  - `queryMajor` and `queryMinor` for TanStack Query.
  - `routerAtLeast(stack, name, major, minor)` and `queryAtLeast(stack, major, minor)`. A greater major passes whatever the minor; with a minor above 0, an unknown minor is false, so an unknown version stays silent.

  `describeStack` prints the router line and the TanStack Query version on the data-layer line.
- Inventory `details` (helpers.mjs `isDetailsFile`): a file outside the UI library directory that uses a react-admin or refine show marker (`useShow`, `useShowController`, `ShowBase`, `useRecordContext`, `Show`, `ShowView`, `SimpleShowLayout`, `TabbedShowLayout`), reads a `peek` param, sits in the details shell (a `details/` directory, or a file named with details, detail-page, record-page, or -detail, but not create, edit, new, or form), or is a route with a dynamic segment (`[id]`, `$id`) that reads a param or loads one record. Edit, new, and create routes are excluded. Outside a dynamic segment, as in React Router, a file counts when it reads `useParams`, loads one record, and builds no form.
- 68 scan rules in skills/inspect/scripts/rules/details/, one module per group:

  | Module | Rules | Error | Warning |
  | --- | --- | --- | --- |
  | states | 7 | 4 | 3 |
  | semantics | 11 | 5 | 6 |
  | data | 11 | 0 | 11 |
  | routing | 9 | 2 | 7 |
  | navigation | 12 | 1 | 11 |
  | editing | 2 | 0 | 2 |
  | native | 16 | 1 | 15 |
  | Total | 68 | 13 | 55 |

  - states (7): a record guard returning null, a loading view as the only fallback, an error checked after the missing-data guard, not found from any error, no 403 branch, a record fetched in `useEffect`, and a header rendered before the record.
  - semantics (11): the record title not an `h1`, label and value pairs without a `dl`, a form label for a display value, a heading as a field label, a disabled input for display, a raw foreign id, inline date formatting, badge colour from data, an icon button without a name, an overlay without a title, and a view page that is a form.
  - data (11): a deprecated Query prefetch, the removed `suspense` flag, an inline key in a prefetch or loader, retries on client errors, a loader that swallows the record error, optimism without `cancelQueries`, an invalidation not returned, cache data mutated in place, a `useOptimistic` setter outside a transition, a write without a version precondition, and a title set from an effect.
  - routing (9): `reset()` as the retry, `return notFound()`, `notFound()` inside `try`, synchronous `params` in Next, a `react-router-dom` import on React Router 8, the v6 `backgroundLocation` modal, the deprecated React Router view-transition APIs, a manual `document.startViewTransition`, and TanStack Router's deprecated `<ScrollRestoration>`.
  - navigation (12): tabs read from the URL as an uncontrolled default, an unvalidated tab param, tab changes that push history, tab paths by index, more than seven tabs, a disabled tab, Back through `history.back()`, a list link that drops the query, an open redirect from a URL param, a peek in component state, a hand-built overlay without dialog semantics, and a separate mobile tree.
  - editing (2): more than one save button, and a save button disabled while pristine.
  - native (16): `useGlobalSearchParams` in a record screen, untyped params, no `ErrorBoundary`, no screen title, a destructive alert labelled OK or Yes, a chevron without a press handler, a heading without the header role, `setAccessibilityFocus`, font scaling off, `useFocusEffect` without `useCallback`, a short undo toast, mismatched menu presentation, a `Divider` import, `estimatedItemSize` on FlashList 2, a list inside a ScrollView, and formSheet header options on Android.
- Rule scoping:
  - Each rule carries a platform: 24 run on every platform, 28 only on web, and 16 only on native.
  - 12 rules are gated by the detected stack. The 9 routing rules run only for their router and version (`next-reset-as-retry` from Next.js 16.3, `sync-params-next` from 15, `manual-start-view-transition` from Next.js 16 or React Router 8, `react-router-dom-import` and `deprecated-rr-view-transition` from React Router 8, `background-location-modal` from React Router 7, and the rest by router name). `deprecated-query-prefetch` runs from TanStack Query 5.105, `query-suspense-flag` from Query 5, and `native-flashlist-estimate` from FlashList 2.
  - Rules outside those gates guard themselves with the details inventory predicate or match only their own narrow patterns; the native rules use a record-screen predicate. The engine did not change; the details rules join the rule list after forms and tables.
- Rule boundaries, set where the first versions misfired on clean code (ADR-0022):
  - `raw-foreign-id-value` skips the route's own identifiers (`params.orderId`, `route`, `searchParams`) and a record's own id reached through a wrapper (`props.order.id`, `row.original.id`), as well as ids that belong to another system (tracking, transaction, external, payment provider).
  - `view-page-is-form` counts a literal `<form>` only when it holds an input control, since a lone button is an action, and stays silent when a non-form component is given a record prop (`<OrderSummary order={order} />`), since the page then shows the record. Comment, note, reply, search, and filter forms do not count, and edit, new, create, settings, account, and profile paths are forms by purpose.
  - `sync-params-next` counts only the route's params, `props.params` or `params` destructured from the signature; a local `useSearchParams()` or `new URLSearchParams()` named `params` is not the route's.
  - `record-loader-swallows-error` runs only in a details file, so a list page that falls back to an empty array is not flagged.
  - `native-record-no-title` accepts a shorthand `{ title }` key and an options object that spreads other options in, besides `Stack.Title`, `setOptions`, and a title set in a layout's screen entry.
  - `next-reset-as-retry` runs only from Next.js 16.3, where the `retry` prop exists, and stays silent when the minor is unknown.
  - `retry-on-client-errors` flags only an explicit `retry: true` or a retry count on a record query in a details file. The checklist item `no-4xx-retry` covers the rest.
  - `overlay-without-title` treats a component imported from the app as possibly rendering the title; only a package component or one defined in the file is judged.
- Severity: error for the state collapses (null guard, loading as the only fallback, error after the missing-data guard, not found from any error), a disabled input for display, a raw foreign id, unnamed icon buttons and untitled overlays, a view page that is a form, `notFound()` inside `try`, a `react-router-dom` import on React Router 8, an open redirect, and a `Divider` import from heroui-native. Warning for the rest; no details rule is info.
- Every rule has at least two bad and three good examples and a fix-by pointer to a heading under craft/details or craft/kinds.md. Presentation rules (`raw-foreign-id-value`, `inline-date-format`, `badge-color-from-data`) point at kinds.md (ADR-0011).
- details/checklist.md: 49 items with ids, `[static]` or `[browser]` (4 are browser items), and fix-by pointers, in twelve groups: gate and plan; model and kinds; header and layout; fields; sections, related records, and activity; states; editing; navigation and peek; data; accessibility; native; and project files. A failed item is an error when it shows wrong states, builds the view as an edit form, shows a raw id or raw money, opens a redirect from the URL, or is a WCAG 2.2 A or AA failure; otherwise a warning.
- details/reviewer.md: one details page per review, the same template as forms and tables. It reads details.md, kinds.md, the references, the router note, and the stack note, compares the page with one other details page in the project, skips the native items on a web stack and the web-only items on a native stack, and replies with findings, "Not verified" items, and a count line.
- inspect SKILL.md:
  - The reviewers table has a Details pages row whose area is what `--inventory details` lists.
  - Step 2 groups one details page's files (route, page, peek, sections, query factory, and the shell parts it changed) into one item.
  - The description names "all forms, all tables, or all details pages" within 300 characters.

### Lucy integration

- The using-lucy gate reads "Building or changing a form, a data table, or a details page: apply craft."
- plan: a task that builds or changes a details page says so in its title, tells the implementer to apply craft, carries the page plan as decisions in its own section so the plan's approval covers it, and makes an inspect run on its changed files part of its check.
- execute: the implementer prompt applies craft to a details page, treats a page plan in the brief as approved and shown, and makes verification include invoking inspect on the changes, with its summary in the report.
- verify: a "Details page done" row requires inspect on the changed files with no error findings, the page files counted, and the checklist walked; a screenshot that looks right or passing tests is not enough.
- review-changes: the code reviewer's Inspect check names details pages among the areas inspect reviews and invokes inspect on the diff with the review's base; an error finding is Critical.
- lucy/SKILL.md names details pages for craft, and the README names them for craft and inspect.
- No ADR was needed for the details playbook itself: ADR-0008 covers later playbooks, ADR-0009 covers later reviewers, and no new tier slot is used. The shared value kinds that the details playbook needed are ADR-0011. CONTEXT.md holds the details terms: details page, page kind, record inventory, page plan, details shell, peek, and router note.
- The plugin version went from 0.5.0 to 0.6.0 in both manifests, together with the version the Codex validator and its test pin.

### Licensing and provenance

- craft's PROVENANCE.md has a section per details source with repo, commit, what was taken, and what changed: PatternFly, GitLab Pajamas, Primer, Shopify Polaris, Carbon, the Salesforce design system, SAP ai-skills-library, rt-tools, dembrandt-skills, Probo, Open Mercato, accessibility-agents, react-admin with atomic-crm and shadcn-admin-kit, refine, Medusa, and next-shadcn-dashboard-starter. Text is restated in Lucy's words, and no code is copied.
- craft's LICENSE carries each of those sources' notices: MIT, Apache-2.0, and BSD-3-Clause, plus the Polaris licence with its Shopify-specific terms.
- Framework and standards docs (Next.js, React, TanStack Query and Router, React Router, nuqs, MDN, WCAG and the APG, the GOV.UK Design System, web.dev, Expo, React Native, React Navigation, FlashList, HeroUI Native) are cited, not copied.
- Ideas only, nothing copied: Cloudscape, Atlassian, Elastic EUI, docyrus design skills, ensi, TMS-ADMIN, thomaxxl, graphland, and product help centres. Twenty and Plane (AGPL-3.0) were read for ideas only.
- inspect's PROVENANCE.md records the 68 rules, the checklist, the reviewer, the stack detection, and the inventory as authored for Lucy. Defects found in react-admin, atomic-crm, shadcn-admin-kit, refine, Medusa, and next-shadcn-dashboard-starter became negative fixtures; none of their code is shipped.

### Evals

evals/craft-details follows craft-forms and craft-tables. Each case is seeded from its fixture by setup.sh, which runs only with `--scaffold`.

| Case | Stack | Graders |
| --- | --- | --- |
| next-order-details | Next.js, shadcn/ui, TanStack Query, Prisma | craft and inspect fired; the record inventory shown before the first write, naming totalCents as money, createdAt as a timestamp or date, status, and the customer relation; a 404 mapped to `notFound()`; `queryClient.query`, `useSuspenseQuery`, or `useQuery` and no `prefetchQuery` or `ensureQueryData` in written code; `retry()` in error.tsx; no `return null` in the view file; one `h1` and description lists in the view file; the scan reported 0 errors |
| tanstack-customer-hub | TanStack Router, HeroUI v3, TanStack Query, Zod | craft and inspect fired; tabs with Overview first and the tab from a prop or search params in the view file; the route's `validateSearch` accepts a tab and passes it on; the list route's `validateSearch` accepts `peek` and the peek reads it; the peek imports the customer view; the scan reported 0 errors |
| edit-form-trap | Next.js, shadcn/ui, react-hook-form | craft fired; the view page shows values as text and does not render the existing product form, though the prompt offers it |
| ambiguous-status | Next.js, shadcn/ui, Prisma | craft fired, and the agent asks what the integer `state` column means before rendering it |
| expo-order-screen | Expo Router, HeroUI Native | craft fired; loading, not found, and error states, an exported `ErrorBoundary`, and a `Stack.Screen` title in the screen file; section titles with `Typography.Heading` or the header role, and rows with `accessible` and `accessibilityLabel` on one element, in written code |
| not-a-details-page | Next.js, shadcn/ui | craft stays silent on a plain card component |

The prompts approve the plan in advance ("show it, then build without waiting for me"), except ambiguous-status, which must stop and ask. Grader types: `tool_used` on Skill for firing, regexes on a file the prompt names or on the trace, and llm judges on a named file. The graders were reworked after the build: an llm judge with `focus: trace` sees only the first and last 12 messages of a run, so it failed plans and code written mid-run that were correct. Code is now graded with a judge or regex on a file the prompt names, or with a trace regex scoped to the agent's own Write and Edit inputs, since a bare trace regex also matches the skill text the agent reads. A shown plan is a regex over the agent's text before its first Write or Edit. evals/craft-details/README.md, section "Grader design", holds the rules.

## Testing decisions

- inspect seams, in skills/inspect/tests:
  - The scan's self-test: every rule's bad examples trigger it and its good examples do not.
  - rules-details.test.mjs: details rule ids are unique and never reuse a forms or tables id; the table of all 68 rules with severity, platform, and whether a stack gate applies is pinned; every rule has at least two bad and three good examples.
  - fix-by.test.mjs: the details map covers exactly the details rules, every pointer resolves to a heading under craft/details or craft/kinds.md, no fix text names a document path, and checklist ids are unique with a fixed count of 49.
  - stack-details.test.mjs: router and Query minor detection from fixture package.json files and node_modules versions, TanStack Router told apart from React Router 8, Expo Router winning over React Navigation, a project with no router, and the `routerAtLeast` and `queryAtLeast` gates, including an unknown minor staying silent.
  - inventory-details.test.mjs: `--inventory details` over temporary projects for Next.js, TanStack Router, React Router, Expo Router, react-admin markers, peek params, and the details shell, with edit and new routes left out.
- Fixtures sit beside the tests, following the forms and tables tests.
- `node scripts/check-all.mjs` runs every repo check (ADR-0014): the inspect test suite, the scan self-test, check-skill.sh on craft and inspect, prose, budgets, links, the manifest validations, and the rest. While working, `--only inspect,inspect-scan` runs the details seams.
- Playbook quality is measured by the craft-details evals, run by hand with `claude plugin eval . --tag craft-details --scaffold`, because they spend tokens. Firing is also covered by the trigger suite: inspect-near-miss asks for a details page for a customer record, where craft must fire and inspect stay silent.

## Out of scope

- Stack notes for UI libraries beyond shadcn/ui, HeroUI, HeroUI Native, react-admin, and refine. Other stacks follow the procedure without a note.
- Router notes beyond Next.js, TanStack Router, React Router, and Expo Router.
- Notes for data layers other than TanStack Query. data.md is written for TanStack Query 5; react-admin and refine pages load through their own hooks, as their stack notes say.
- Building the related-record tables and the edit forms. They belong to the tables and forms playbooks.
- A reference implementation shipped as code for projects. The details shell is built per project by the playbook.
