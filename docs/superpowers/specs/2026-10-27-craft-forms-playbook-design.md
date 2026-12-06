# Craft skill and forms playbook design

Date: 2026-10-27
Status: built; this document describes the code as it stands on master on 2026-12-06

Research: [docs/notes/2026-10-27-forms-research.md](../../notes/2026-10-27-forms-research.md). Decision records: ADR-0008 (craft), ADR-0009 (inspect), ADR-0011 (value kinds). Glossary: CONTEXT.md.

## Problem statement

Adnan sees coding agents fail the same way whenever they build a form. They type a free-text input where the field has a fixed set of values, put a raw HTML `<input type="date">` into a project whose UI library has a date picker, and pick controls and validation without reading the data model the form writes to. They rarely add input help, never split a large form into steps, and give thin feedback on errors and submission. The UI library varies by project (shadcn/ui, HeroUI web, HeroUI Native), so a fix tied to one library does not help.

When this work started, every Lucy skill was a process skill. None told an agent what a good result looks like in a specific implementation area, and the third-party form skills studied prescribe a fixed stack, use raw HTML controls, and ignore the data model.

## Solution

A model-invoked `craft` skill holds playbooks for implementation areas where agents cut corners. Its core detects the project's stack and inventories the components the UI library offers, asking the vendor's own tools for component details. The first playbook, forms, walks the agent from the data model to a finished form: it reads the source of truth, builds a field inventory, maps every field to the library's right control with autofill and input help, picks the structure (one page or steps), wires validation and feedback by form size, and proves the result by invoking the `inspect` skill, which runs a scan and walks the forms checklist. craft fires on its own when an agent builds or changes a form, and Lucy's flows (plan, execute, review-changes, verify) carry it into planned and autonomous work.

The tables and details-page playbooks later joined craft the same way. This document covers the core and the forms playbook.

## User stories

1. As Adnan, I want an agent that builds a form to use the project's UI library components, so that no raw HTML control appears where the library has one.
2. As Adnan, I want the agent to detect which UI library, base or platform, form library, and validation library the project uses before writing a field, so that the playbook works in any of my projects.
3. As Adnan, I want the agent to read the data model the form writes to (shared schemas, database schema or migrations, DTOs, OpenAPI or GraphQL, the record type) and list every field, so that controls and constraints match the data.
4. As Adnan, I want a field with a fixed set of values to get a RadioGroup, ToggleGroup, Select, or Combobox chosen by option count, so that users never type a value from a known list.
5. As Adnan, I want dates handled by the library's picker for near-term dates and by three typed day, month, and year inputs (or HeroUI's segmented DateField) for memorable dates, so that users pick dates the way that suits each case.
6. As Adnan, I want date values converted correctly between the control and the backend type, so that no date shifts by a day or loses its zone.
7. As Adnan, I want relations rendered as a searchable Combobox keyed by the record's primary key, loading options from the app's own data, so that users pick existing records instead of typing ids.
8. As Adnan, I want arrays rendered as field arrays whose add and remove controls follow the model's min and max, so that the form cannot produce data the model rejects.
9. As Adnan, I want money entered as text with a decimal keyboard and shown with Intl formatting in the record's currency, so that amounts are not mangled by number inputs or float formatting.
10. As Adnan, I want every personal-data field to carry the right autocomplete token from the WHATWG list, so that browsers and password managers can fill it.
11. As Adnan, I want the agent to add free input help wherever it fits (Intl lists of countries, currencies, time zones, and languages; suggestions from the app's own data; phone parsing; natural-language dates; email typo hints), so that forms are faster to fill.
12. As Adnan, I want the agent to propose and ask before adding any lookup that needs an API key, costs money, or sends user data to a third party, so that nothing like that lands silently.
13. As Adnan, I want fields the server sets to stay out of the form, known values prefilled, derivable values derived, and deferrable fields proposed for deferral, so that users answer only what is needed.
14. As Adnan, I want the agent to propose a schema together with the field table when no data model exists yet, and build the form only from the approved schema, so that the form never dictates the model.
15. As Adnan, I want medium and large forms to wait for my approval of the field table before code, and small forms to show the table and build right away, so that I review where it matters.
16. As Adnan, I want large forms split into steps with per-step validation, a draft that survives a reload, back navigation that restores state, and a review step, so that long forms are manageable.
17. As Adnan, I want progress shown as "Step n of m" with the section title, and a full Stepper only for short, fixed, linear flows, so that progress stays honest when steps are conditional.
18. As Adnan, I want validation timing to follow form size (small forms on blur, medium on submit, large per finished section, then live), so that errors appear when they help.
19. As Adnan, I want larger forms to show a focused error summary linking to each field, and short forms to focus the first invalid field, so that users find what to fix.
20. As Adnan, I want server errors mapped onto their fields with a form-level fallback, so that a rejected submit says exactly what to change.
21. As Adnan, I want a pending state that keeps the button label, ignores repeat clicks, and never disables submit while the form is merely incomplete, so that users neither double-submit nor face a dead button.
22. As Adnan, I want success feedback, an unsaved-changes warning, and async checks that debounce, cancel stale requests, and never treat a timeout as a rejection, so that the form behaves well around the edges.
23. As Adnan, I want the agent to invoke inspect on its changes before it says a form is done, and to report anything it could not verify, so that "done" has evidence.
24. As Adnan, I want the scan to exit non-zero only on error-severity findings or files it could not read, and to print every finding with its location, fix, and the craft section that fixes it, so that its verdict is trustworthy and actionable.
25. As Adnan, I want a scan finding suppressible only with a written reason that the agent reports, so that false positives do not block work and nothing is silenced quietly.
26. As Adnan, I want plan to carry the field table in form tasks, execute to brief implementers to apply craft, review-changes and verify to invoke inspect when the diff touches a form, so that autonomous work gets the same treatment as interactive work.
27. As Adnan, I want craft to defer to the vendor tools for component APIs and to say what to do when they are missing, so that the playbook does not go stale as libraries change.
28. As Adnan, I want each later playbook to add only its own files under craft, so that new areas cost files, not a new skill slot.
29. As Adnan, I want evidence that craft improves agent output, through eval cases run with and without the plugin, so that the playbook earns its listing slot.
30. As a Codex user of Lucy, I want craft to work there too, so that the playbook is not Claude-only.

## Architecture

Four parts, each a module with a small interface.

**The craft core** is the skill's entry document, skills/craft/SKILL.md. Its interface is the description that triggers it and the two steps every playbook starts with: detect the stack, then inventory the components. Detection is one command, `node <craft>/../inspect/scripts/scan.mjs --stack`, run from the project directory being changed. It prints the UI library with its base or platform, the form library, the validation library with versions, the vendor tools the project configures, and the installed shadcn components, plus what the later playbooks need (table engine, router, data layer, URL-state library, virtualizer). When it reports no UI library but the code imports one, the agent names the library itself and follows the playbook without a stack note. The inventory asks the vendor (shadcn CLI `info` and `docs`, the shadcn skill, the HeroUI MCP `list_components` and `get_component_docs`); with no vendor tool, the agent reads the installed component files and package types. A missing component is added from the same library or asked about, never replaced with raw HTML or a second UI library. The core ends with a table that routes each kind of task to its playbook, and one rule that holds for every playbook: show the plan step's artifact (for forms, the field table) as a message before writing the first file, even when the user approved in advance.

**The forms playbook**, skills/craft/forms.md, is a procedure with seven steps, each ending on a completion criterion, and the reference files under skills/craft/forms/ that the steps consult.

**Value kinds**, skills/craft/kinds.md, say what a field's value is; every playbook reads them and the forms field map projects each kind onto a control (ADR-0011).

**The scan and the forms reviewer** live in the inspect skill (ADR-0009). The scan, skills/inspect/scripts/scan.mjs, is a dependency-free Node program with a file selector, a stack detector, a light JSX reader, an engine, a reporter, and one rule table per area. Its interface is one command with a handful of flags, a findings report, and an exit code. The rule table is data; adding a rule never touches the engine. The forms reviewer is a checklist (skills/inspect/forms/checklist.md) and a reviewer prompt (skills/inspect/forms/reviewer.md).

Data flow: the core runs the stack detector and the vendor tools; the playbook builds the field inventory from the model and writes code; the agent invokes inspect, which runs the scan over the changed files with the stack detected per package, applies each rule whose platform and guard match, walks the checklist, and reports each finding with its fix-by pointer into craft; the agent fixes errors by applying the section the pointer names, records suppressions, and reports.

Error handling: the scan exits 2 on bad usage or an internal failure and says which, so a broken scan is never read as a pass. A file the JSX reader cannot read (unbalanced braces or tags) is listed as not scanned and makes the run exit 2, so a partial scan never passes. A missing vendor tool downgrades the inventory to reading installed files, and the agent says so.

## Implementation decisions

### craft skill

- Name `craft`, model-invoked, in tier 2 (ADR-0008). PROVENANCE.md's Tier section: model-invoked because the agent must apply it unasked whenever it builds or changes a form or input flow.
- Description, trigger first and within the 300-character limit check-skill.sh enforces. With three playbooks it reads: "Use when building or changing a form, input flow, data table, or details page in any UI stack: detect the library, map the data model, pick real components, prove it with inspect." Each later playbook adds its trigger.
- The core holds only the shared steps, the playbook table, and the plan-step rule; each playbook's procedure lives in its own document beside the core, its reference files in a directory named after it. kinds.md is shared by all playbooks.
- Vendor skills are invoked through the host's skill mechanism only when present, one per invocation, following the repo rule on invoking skills.
- agents/openai.yaml carries no `allow_implicit_invocation: false`, so Codex can fire craft implicitly.
- craft depends on inspect being installed beside it, for stack detection and the proof step (ADR-0009).

### Forms playbook steps

1. Stack: the stack line from the core, naming the UI library, its base or platform, the form library, and the validation library with major versions.
2. Source of truth: the data model the form writes to, searched in order: a schema shared by client and server; the database schema or migrations; server DTOs or validators; an OpenAPI or GraphQL schema; the record's TypeScript type. When the server's schema can be imported, the client imports it. With no model, the agent proposes a validation schema shared by client and server, shows it with the field table, and writes the form only after approval.
3. Field inventory: one row per model field (key, kind, required or nullable, default, constraints, enum options, value source). The kind comes from kinds.md. A kind the field map does not cover stops the agent for a decision; it never becomes a text input by default.
4. Audit and map: server-set fields are not rendered, except an enum the person may reasonably choose on create, which stays visible and preselected to its default. Known fields are prefilled, derivable fields derived and editable, nullable fields not needed now proposed for deferral, and a NOT NULL column with no default asked about, since deferring it changes the schema. Confirmation duplicates are dropped. Each remaining field gets a control, an autocomplete token, input help, constraints, and help text from the field map and the autofill reference. The form size follows: small up to 4 visible fields, medium 5 to 8, large above 8 or with 3 or more sections. Every form's table (field, control, validation, autocomplete) is shown as a message before the first file. Medium and large forms then wait for approval; small forms build right away; a table already in an approved plan or spec counts as approved.
5. Structure: one page with fieldsets and legends, or steps per the multi-step reference. A review step for multi-step forms and for high-stakes forms (payments, legal, medical), even on one page.
6. Build: per the stack note's slot table and binding recipe and the feedback reference: timing by form size, an error summary for large and multi-step forms, focus on the first invalid field otherwise, server errors on their fields, visible labels tied to every control, and focus that follows the visual order and stays visible. Done when every field renders with its mapped control and the project's type check or build passes for the changed files.
7. Prove: invoke inspect through the host's skill mechanism; running scan.mjs or reading inspect's files does not replace the invocation. Done when inspect reports no error findings, its scan counted the form's files, and every checklist item is checked. The report carries inspect's summary, every suppression with its reason, and every item marked "Not verified".

### Forms playbook references

- **Field map** (forms/field-map.md). A table from value kind to control role, then one section per group of kinds, stated by role and resolved per stack in the stack notes. Control resolution order: a convention the project already follows, then the section for the kind, then a decision with the user.
  - Enums and booleans: RadioGroup or ToggleGroup up to 5 options, Select from 6 to 30, Combobox above 30 or whenever options come from data. On and off: Checkbox in a form, Switch for a setting. Several answers from a short list: CheckboxGroup with an exclusive "None" last; a multi-select dropdown for long lists only. Nothing preselected in a question. An "Other" choice only when the model has the enum value and a nullable text column for it.
  - Relations and people: async Combobox, item id equals the primary key, label as text value, options from the app's own data with the query encoded, the existing value loaded by id on edit, dependent fields reset when the parent changes. To-many relations use `multiple` with chips.
  - Arrays and nested objects: field array keyed by the library's stable id, add and remove disabled at the model's max and min, remove buttons named for their row, move up and down when order matters and drag never the only way. A nested object is a fieldset in the same form, read through the form library's context, never a second `useForm`.
  - Dates and durations: near-term dates use the library picker that also accepts typing; memorable dates use three day, month, and year inputs on shadcn (no auto-advance) and the segmented DateField on HeroUI, never a calendar; month and year for approximate dates and card expiry; time-only fields use the library time field, or `Input type="time"` on shadcn, which has no time component. Dates shown to the user use the user's locale. A date-only value never goes through a JS `Date`; conversion per library lives in the stack notes.
  - Numbers and money: text with `inputmode="numeric"` for codes, phone, postal, card, and account numbers; decimals as text with `inputmode="decimal"`, trimmed, a decimal comma replaced with a point, and `""` mapped away before the schema's number parse; `type="number"` only for true quantities. Money is stored as the model stores it (minor units or a decimal string), the unit sits outside the input and in the label, and display uses `Intl.NumberFormat` with the record's currency.
  - Text, identifiers, contact, and files: the field rules from the GOV.UK and web.dev studies (one full-name field unless the model splits it, any letters, marks, apostrophes, and hyphens accepted; password with show and hide, no maximum, no composition rules; one card-number field never split; one-time code as text; one phone field parsed with libphonenumber-js and no mask; no confirm-email field; address lines with optional county and a manual route; file constraints mirrored in `accept` and object URLs revoked).
  - Value rules: `""` becomes undefined, or null for nullable columns; the `z.coerce` traps named, with `z.preprocess` or `z.stringbool()` instead; editable prefill belongs in the form's default values, not the schema default; values trimmed; input never filtered or masked while typed; text lengths get a character count and a validation message, not a `maxLength` attribute; other constraints mirrored into `required`, `type`, `min`, and `max`.
- **Autofill** (forms/autofill.md). The WHATWG autofill field names by control group, the grammar, the allowed names per element type, copied with credit. React Native's `autoComplete` and `textContentType` per field, and keyboards per kind. The input help catalog: free and keyless sources (Intl lists, the app's own data, libphonenumber-js, chrono-node, a local email typo map, prefill from the signed-in user, company from the email domain) and the ask-first list (address lookup, enrichment, breached-password checks, geo-IP), each proposed with its key, cost, and the user data it sends, and always keeping the manual route.
- **Feedback** (forms/feedback.md).
  - Validation timing by form size: small forms validate first on blur, medium forms on submit, large forms when a section is finished (a step's Continue, or focus leaving a fieldset on a long single page). Every size then revalidates live. Character overflow, debounced async checks, and non-blocking warnings may appear early in any size.
  - React Hook Form recipes: `mode: "onTouched"` for small; `mode: "onSubmit"` with `reValidateMode: "onChange"` for medium. Large forms use `mode: "onChange"` and show a field's error, and set its invalid flags, only once its section is finished or after a submit attempt; the section's Continue calls `trigger(sectionFields, { shouldFocus: true })`. Why: `reValidateMode` applies only after a submit, so `onSubmit` with a section trigger would never revalidate live during the steps. The stack notes give the TanStack Form and React Aria equivalents.
  - Announcement ladder: a focus move needs nothing more; a message tied to a control uses aria-describedby; non-urgent messages use a status region; urgent ones use an alert. Live regions exist before their text, and `aria-live="assertive"` is not used.
  - Error summary for multi-step and large forms: at the top, focused after a failed submit and never on blur, one link per error that moves focus to its field through the form library, and an "Error: " title prefix. Short forms focus the first invalid field. Inline errors always.
  - Message shapes by state (empty, unanswered choice, length, number, money, characters, date), adapted from GOV.UK and written in the app's language through its i18n setup, with no "please", "sorry", "invalid", or "is required".
  - Server errors: one envelope (field errors keyed by path, form errors), the project's existing shape when it has one; unknown keys and non-field failures go to a form-level message, never `alert()`; nested paths joined with dots; values kept on failure.
  - Pending: label kept with a spinner, repeat clicks ignored, the library's pending prop or `aria-disabled`; never disabled while the form is merely incomplete; an idempotency key for payments and sends, and no automatic retry without one.
  - Success: an immediate next step; toasts never carry the only copy of an error or an action, error toasts stay until dismissed.
  - Unsaved changes: the form library's dirty state drives a `beforeunload` guard and the router's blocker.
  - Async checks: debounced after entry, previous request aborted, stale responses dropped, pending shown, a timeout or unknown result never treated as a rejection, the server re-checks on submit, account existence never revealed on sign-in and reset forms (asked about on sign-up).
  - Conditional fields: hidden fields are cleared and not validated; changes are announced.
- **Multi-step** (forms/multi-step.md).
  - When to split: more than 8 visible fields after the audit, 3 or more groups, or branches. Public acquisition forms (sign-up, lead, quote, application) split above 5 fields. Forms of 3 or fewer fields never split. Edit and settings forms for an existing record use fieldsets on one page.
  - Step design: one topic per step, eligibility and branching questions first, easy first and sensitive last, each step quick, nothing asked twice.
  - Validation: each step validates its own fields, taken from the step schema's keys; cross-step rules live on the full schema; final submit validates everything; going back never validates.
  - Drafts: local by default under a namespaced key, secrets and payment data excluded, an expiry, a restored notice with a discard option, cleared on success. Server-side drafts are proposed and asked about.
  - Navigation: each step is a history entry, the URL carries the step index and never field values, back restores the step as the user left it, focus moves to the step heading, the document title names the step, and a sticky footer gets scroll padding.
  - Progress: "Step n of m" with the section title; a full Stepper only for short, fixed, linear flows.
  - Review step: a section per group with a change link per answer that returns to the review, "Not provided" for skipped optional answers, new follow-up questions asked before returning, and a final button that names the action.
- **Stack notes** (forms/stacks/), one each for shadcn/ui, HeroUI web, and HeroUI Native, each with:
  - Detection specifics (shadcn's components.json and `info` for the base; HeroUI's packages, style import, and Pro packages; HeroUI Native's provider).
  - A slot table modelled on AutoForm's adapter contract: which component fills the form, the field wrapper (label, description, error), the group, the array and its items, and submit, and which component fills each control role.
  - Binding recipes per form library (React Hook Form and TanStack Form on the web, with the TanStack timing given in the shadcn note; React Hook Form on Native), forwarding `ref` and `onBlur` on every controlled component, with the timing recipe for each size.
  - Pitfalls from the studies. shadcn: Base and Radix API differences, a third base (`aria`) that the CLI accepts and the docs do not describe, for which the agent reads the installed files; Combobox built on Base UI; the date picker built from Popover and Calendar with locale and time zone rules; Field does not wire `aria-describedby`, so the recipe sets ids; `FieldError` rather than `FieldDescription` for errors; the legacy Form API. HeroUI web: version 3.2.2 or later, `@internationalized/date` installed explicitly, `validationBehavior="aria"` with a form library, errors through `FieldError` because v3 has no `errorMessage`, the `@internationalized/date` conversion table, `useAsyncList` from react-aria-components, and DateField segments that auto-advance (kept for memorable dates because segments accept typing and arrow keys). HeroUI Native: no form or validation engine, change-handler names, Pro date value shapes including the JSON-string range, iOS overlay offset, phone field clearing on country change.
  - Checked facts with the source and date each was read.
  - A licensing boundary: HeroUI Pro material is restated as ideas, never copied.

### Inspect scan

- Modules: the command (scan.mjs), the file selector, the stack detector (one function from a package root to a stack description, also behind `--stack`), the JSX reader (elements with attributes joined across lines, string literals, comments, imports, catch blocks, line numbers, and a masked copy of the text), the engine, the reporter, the helpers, and one rule table per area. The forms table is split by topic (controls, labels, autofill, schema, feedback, keyboard, stacks) with a fix-by map.
- Command: `scan [--stack] [--base <ref>] [--all] [--json] [--self-test] [--inventory <area>] [paths...]`. Default target: files changed since the merge base with the default branch plus untracked files, limited to `.tsx`, `.jsx`, `.ts`, and `.js` (not `.d.ts`). Every mode skips `node_modules`, `dist`, `build`, `out`, `coverage`, and every directory whose name starts with a dot, because a dry run on a real project found false positives in `.claude/worktrees`. Each file is scanned against the stack of its nearest package root, so monorepos work. `--inventory forms` lists the files that belong to the forms area instead of scanning. Exit 0 with no error findings, 1 with any, 2 on usage errors, internal failure, or unreadable files.
- Rule record: id, severity (error, warning, info), platform (web, native, all), an optional guard over the detected stack, the reason, the fix, a reference (a WCAG criterion or the source study), the check, good and bad examples, and a fix-by pointer to the craft section that fixes it, taken from the area's fix-by map. Renaming a craft heading a pointer names breaks the fix-by tests.
- Severity: error for the three named failures, clear WCAG 2.2 A or AA violations, build breaks, real bugs, and preselected consent; warning for heuristics; info for style and low-signal checks. Only errors fail the scan.
- Suppression: `// inspect-ignore <rule-id>: <reason>` on the finding's line or the line directly above, rather than on the element's first line, because a comment rarely fits on a JSX element's opening line. A suppression without a reason is itself an error finding; the report lists every suppression.
- Report: one entry per rule with every location, the fix, the fix-by pointer, and the reference; the suppressed and not-scanned lists; a summary line `errors N, warnings N, info N, suppressed N, files N`; `--json` for machines. A run with no files prints "no files to scan" and exits 0, which is right for CI-like runs; the proof step, not the exit code, guards against an empty scan by requiring that the summary counts the form's files.
- Self-test (`--self-test`): every rule's bad examples trigger it and its good examples do not, and ids are unique.
- The forms rule table, 70 rules:

| Rule | Severity | Platform | Flags | Guard |
|---|---|---|---|---|
| raw-date-input | error | web | `<input>` or the library Input with type date, datetime-local, month, week, or time | the library has a date picker; `type="time"` skipped on shadcn, which has no time component and whose own time recipe uses that input |
| raw-select | error | web | native `<select>` | the library has a Select; its own native-select component is allowed |
| enum-as-text | error | all | a text input bound to a key declared as an enum in a schema in the same file | same-file schema |
| raw-form-control | warning | web | raw input, textarea, checkbox, or radio | a UI library is present; hidden and file inputs and the library's own component files skipped |
| select-multiple | warning | web | `<select multiple>` or a multiple Select over a short static list | none |
| option-count-mismatch | warning | all | a static Select with 5 or fewer items, or a static RadioGroup or ToggleGroup with more than 5 | static children only |
| calendar-only-dob | warning | all | a Calendar or date picker bound to a dob, birth, or bday name | none |
| number-input-for-codes | error | all | `type="number"` on phone, tel, zip, postal, card, cvc, cvv, otp, code, pin, iban, or account names | name heuristic |
| number-input | warning | web | any other `type="number"`, including HeroUI TextField | quantity-like names skipped |
| money-tofixed | warning | all | `.toFixed(2)` beside a currency symbol or a price, amount, or total name | none |
| split-card-number | info | web | three or more card inputs with numbered names | none |
| honorific-select | info | all | a Select or RadioGroup for title, honorific, or salutation | none |
| placeholder-as-label | error | all | a control with a placeholder and no label, aria-label, aria-labelledby, or label prop | library components with a label prop skipped |
| unlabeled-control | error | web | a raw control with no accessible name | hidden inputs skipped |
| orphan-label | warning | web | a `htmlFor` with no matching id, or a text-only label with no control | file level |
| aria-ref-missing-id | warning | web | an aria-describedby or aria-labelledby id with no matching element | template ids skipped unless the prefix is found |
| label-not-in-name | warning | all | an aria-label that does not contain the visible text | single element |
| required-marker-announced | info | web | a literal asterisk in a label without aria-hidden, or a hidden "(required)" beside `required` | none |
| manual-aria-in-library-field | warning | web | aria-describedby or aria-invalid on a FormControl child | the legacy shadcn form component exists |
| autocomplete-invalid | error | web | an autocomplete value outside the WHATWG grammar or not allowed for its element type | none |
| autocomplete-off-personal | error | web | `autoComplete="off"` on a field whose name or type matches a personal-data token | none |
| missing-autocomplete | warning | web | an email, tel, or password input or a name-like field without autoComplete | none |
| native-autofill-missing | warning | native | an email, password, phone, or name field without autoComplete or textContentType | React Native present |
| spellcheck-on-identifiers | info | web | an email, username, or code field without `spellCheck={false}` | none |
| maxlength-on-text | warning | web | maxLength on text, email, or password inputs or a Textarea | one-time-code inputs skipped |
| paste-blocked | error | all | an onPaste handler that prevents the default | none |
| input-keystroke-filter | warning | all | an onChange that writes back a stripped value, or an input-mask library import | formatting on blur allowed |
| autofocus | warning | web | autoFocus | none |
| viewport-zoom-blocked | error | web | `maximum-scale=1` or `user-scalable=no` | none |
| placeholder-ellipsis | info | all | a placeholder ending in three periods | none |
| disabled-until-valid | error | all | submit disabled or isDisabled bound to isValid, isDirty, or a missing value | pending flags alone not flagged |
| pending-native-disabled | info | web | a submit disabled by isSubmitting, isPending, or loading | library pending props skipped |
| coerce-boolean | warning | all | `z.coerce.boolean(` | none |
| coerce-number-optional | warning | all | `z.coerce.number()` made optional or nullable | none |
| latin-only-name-pattern | warning | all | an ASCII-letter or `\w` pattern on a name-like key | none |
| password-composition | info | all | uppercase, digit, or symbol patterns in a password schema | none |
| confirm-email-field | warning | all | a confirm, repeat, or verify email key | confirm-password never flagged |
| preselected-consent | error | all | a consent, terms, agree, marketing, newsletter, opt-in, or subscribe checkbox or switch that starts checked, a `defaultValues` block setting such a key to true, or a Zod `.default(true)` on one | test, spec, and stories files skipped; other places a default is set are not read |
| quoted-template-placeholder | error | all | `${` inside a single- or double-quoted string | known template strings skipped |
| error-message-wording | info | all | please, sorry, oops, invalid, "is required", or "An error occurred" in validation messages | schema and setError messages only |
| index-key-field-array | warning | all | `key={index}` inside a field array map | files using a field array |
| swallowed-submit-error | warning | all | a submit catch block whose only statements log to the console | submit handlers |
| toast-only-submit-error | warning | all | an error toast in a submit catch or onError with no field, root, or form-level error state | submit handlers |
| alert-for-errors | warning | web | `alert(` in a form file | form files |
| reset-in-catch | warning | all | `reset(` inside a catch block | none |
| live-region-mount-with-text | warning | web | a status or aria-live element rendered conditionally | the library Toaster skipped |
| assertive-live-region | info | web | `aria-live="assertive"` in a form file | none |
| aria-invalid-literal | info | web | aria-invalid set to a constant true | stories and fixtures skipped |
| no-unsaved-guard | info | all | a form-library form with no beforeunload, router blocker, or guard | heuristic |
| retry-on-mutation | info | all | retries on a mutation or a retry loop around a POST without an idempotency key | none |
| unencoded-url-param | warning | all | a template query parameter not passed through encodeURIComponent or URLSearchParams | none |
| account-enumeration-message | warning | all | "already registered", "already exists", or "no account" in sign-in or reset files | sign-up files skipped |
| nested-useform | warning | all | a component that calls useForm without a form element or submit handler | file level |
| object-url-leak | info | web | createObjectURL without revokeObjectURL | file level |
| positive-tabindex | warning | web | a tabIndex of 1 or more | none |
| div-onclick | warning | web | a div or span with onClick | form files |
| role-without-keys | warning | web | an interactive role with no key handler on the same element | none |
| outline-none-no-focus-visible | warning | web | outline-none with no focus-visible style in the same class list | none |
| tooltip-on-disabled | warning | web | a tooltip wrapping a disabled element | nearby lines |
| drag-without-alternative | warning | all | a drag-and-drop import in a field-array file with no move or swap call | form files |
| sticky-submit-no-scroll-padding | info | web | a sticky or fixed bottom bar in a form file without scroll padding | none |
| heroui-errormessage-prop | error | web | `errorMessage=` on a HeroUI v3 component | HeroUI web present |
| heroui-rhf-validation-behavior | warning | web | a Controller around a HeroUI field without `validationBehavior="aria"` on the field or form | HeroUI web and React Hook Form present |
| heroui-react-stately-import | error | web | an import from `@react-stately/data` not declared in package.json | none |
| heroui-listbox-name-id | info | web | a ListBox item id taken from a name in a form field | HeroUI web present |
| picker-value-through-date | warning | all | `new Date(` or `.toISOString()` applied to a picker value | files importing `@internationalized/date` |
| native-daterange-unparsed | info | native | a Native Pro DateRangePicker value used without JSON.parse | HeroUI Native Pro present |
| shadcn-controller-missing-ref | warning | web | a Controller render for a Select, Checkbox, RadioGroup, Switch, Combobox, or date trigger that does not forward ref and onBlur | shadcn and React Hook Form present |
| shadcn-legacy-form-api | info | web | FormField, FormItem, or FormControl imports where the Field component exists | shadcn present |
| date-format-no-locale | warning | all | date-fns `format(` without a locale, `toLocaleDateString()` without a locale, or a hard-coded date format string | none |

### Forms reviewer

- The checklist groups items under model coverage, controls, input help, structure, feedback, accessibility, and real data (the longest allowed value, non-Latin names, pasted values with spaces, a slow network). Each item has an id, a `[static]` or `[browser]` tag, and a fix-by pointer into craft. A failed item is an error when it leaves free text where the model has a fixed set, a raw date input where the library has a picker, a control that contradicts the model, or a WCAG 2.2 A or AA failure; otherwise a warning.
- Every check the agent could not run is reported as "Not verified", never assumed. A checklist failure the scan already reported on the same line is listed once.
- The reviewer prompt is the same steps whether the agent follows them for the diff or dispatches one review subagent per form for a named scope of several forms; inspect asks before dispatching those subagents.

### Lucy integration

- The constitution (using-lucy) carries one gate line: "Building or changing a form, a data table, or a details page: apply craft." The lucy router lists craft among the skills that apply themselves.
- plan: a task that builds or changes a form says so in its title, tells the implementer to apply craft, carries the field table (and a proposed schema when there is no model) in its own section so the plan's approval covers it, and makes an inspect run on its changed files part of its check (ADR-0016).
- execute: the pre-flight scan sends a form task that lacks its field table to the user for approval before Task 1; the implementer brief tells the implementer to apply craft and to invoke inspect on its changes, with the summary in its report.
- review-changes: the code reviewer invokes inspect when the diff touches an area in inspect's reviewer table.
- verify: a "form done" claim needs inspect on the changed files with no error findings, the form files counted, and the checklist walked.
- The model-invoked ceiling, the README's description of craft and inspect, and the skill system spec's decision entries follow ADR-0008 and ADR-0009; CONTEXT.md holds the craft and inspect terms. Plugin validation runs as part of `node scripts/check-all.mjs` (ADR-0010, ADR-0014).

### Licensing and provenance

- skills/craft/PROVENANCE.md names each source by repo, path, and commit (or URL and read date), what was taken, and what was changed. skills/inspect/PROVENANCE.md records that the scan, rules, tests, and checklist were split from craft and points at craft's record for sources.
- skills/craft/LICENSE carries the MIT notice of every MIT source whose text or code is adapted, the Apache-2.0 license with attribution for adapted React Aria and HeroUI open-source material, CC BY 4.0 credit for the WHATWG table and web.dev, the BSD 3-Clause notice for the token allow-list in skills/inspect/scripts/rules/forms/autofill-tokens.mjs, and the OGL v3.0 statement for GOV.UK patterns. No HeroUI Pro text or code is copied.
- danielmeppiel/form-builder has no license file; its MIT statement in its own text is taken at face value, as Adnan decided.

## Testing decisions

- The scan is the module with real logic, so it carries the tests, through its command interface and its exported detector, reader, and engine, under skills/inspect/tests/ with `node --test` and no dependencies. check-all runs the suite and `scan.mjs --self-test`.
- Stack detection: fixture project directories for shadcn on Radix, shadcn on Base UI, HeroUI web, HeroUI Native, and a project with no UI library; each asserts the detected stack.
- JSX reader: attributes split across lines, comments, string literals, nested elements, and catch blocks, each asserted on line numbers.
- Rules: one generated test per rule from its good and bad examples, so a rule without examples fails the suite.
- Fix-by pointers: every forms rule and checklist item points at a craft heading that exists.
- Command: exit codes 0, 1, and 2; report shape; `--json` shape; a suppression without a reason fails; `--base` selects the right files in a temporary git repository; `--all` skips dependencies and hidden directories; `--inventory` lists form files and rejects unknown areas.
- Behavior of the playbook is tested with `claude plugin eval` cases in evals/craft-forms/, run by hand, each with and without the plugin: a shadcn project with a Prisma Invoice model holding an enum, dates, a relation, and money; a HeroUI web project with a long job application schema; a request with no data model; a small sign-in form; and a not-a-form control case where craft must stay silent, because a with-and-without eval needs a case that shows craft does not fire on everything. Fixtures are plain files without installed packages, seeded by each case's setup script. Graders check that craft fired (or stayed silent), that inspect ran, the field table shown before the first write, control choices, no raw date input, multi-step structure and HeroUI wiring, the schema-first behavior with no form file written, small-form timing and autofill, and a clean scan summary (a trace regex for `errors 0`). LLM judges grade only files or the last message; a property that sits mid-run is graded by a regex over the agent's own text or Write and Edit inputs, because a trace judge sees only the first and last lines of a run. One run per case bounds cost.
- The listing cost is checked by hand with the Skills row of /context after linking.

## Known limits

- enum-as-text sees only enums declared in the same file. Following imports or Prisma enums needs module resolution the dependency-free reader does not have, so the checklist's `enum-controls` item checks every enum field's control by hand.
- preselected-consent reads element props, `defaultValues` blocks, and Zod defaults only; a consent default set elsewhere goes unflagged.
- With TanStack Form's `revalidateLogic`, `modeAfterSubmission` takes effect only after the first submit, so a small TanStack form (`mode: "blur"`) keeps validating on blur, not live, until the first submit attempt, unlike React Hook Form's `onTouched`, which goes live after the first blur.
- The scan reads JavaScript and TypeScript with JSX only.

## Out of scope

- Stack notes for libraries other than shadcn/ui, HeroUI web, and HeroUI Native; other stacks get the general procedure only.
- Vue, Svelte, Angular, and server-rendered template forms in the scan.
- A full JavaScript parser or any runtime dependency in the scan.
- Running eval cases in CI.
- Copying vendor component documentation into the stack notes.
