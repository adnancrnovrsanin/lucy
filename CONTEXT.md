# Lucy

Lucy is Adnan's personal plugin system of skills, hooks, and agents for Claude Code, Codex, OpenCode, and Antigravity. This glossary covers terms that are specific to Lucy.

## Hosts

**Host**:
An agent harness Lucy supports: Claude Code, Codex, OpenCode, or Antigravity. Each has its own package at the repo root, and all share skills/.
_Avoid_: provider, platform, client

**Front end**:
An app that launches hosts and adds no skill layer of its own, such as T3 Code. Lucy support for a front end means support in each host it launches.
_Avoid_: host (for T3 Code), wrapper

## Craft

**Craft skill**:
The model-invoked skill that holds Lucy's playbooks and the stack detection they share.
_Avoid_: specialist skill, domain skill

**Playbook**:
A procedure plus its reference files for one implementation area where agents tend to cut corners, such as forms.
_Avoid_: domain, guide, recipe

**Plan step**:
The step in every playbook where its plan (field table, table plan, or page plan) is shown to the user as a message before the first file is written.

**Stack note**:
A playbook reference file for one UI library or platform, naming which component fills each role and the library's pitfalls.
_Avoid_: adapter, library guide

**Field inventory**:
The table a form starts from: one row per field of the data model, with its value kind, requiredness, default, constraints, options, and source.
_Avoid_: field list, form spec

**Field table**:
The field inventory after the audit, one row per visible field with its control, validation, and autocomplete token; the form's plan, approved before it is built.
_Avoid_: form plan, field map (the field map is the reference file that picks controls)

**Form size**:
The band a form falls in by visible fields: small up to 4, medium 5 to 8, large above 8 or with 3 or more sections.

**Data table**:
A table whose rows come from a data source and that people sort, filter, page through, or select from.
_Avoid_: grid (unless cells are edited in place), list view

**Static table**:
A table whose content is fixed in the page, such as a pricing comparison; the tables playbook gives it only semantics.

**Value kind**:
What a field's value is, combining its technical type (integer, decimal, timestamp, foreign key) with its meaning (price, quantity, status, person, relation); it decides how the value is shown, entered, sorted, and filtered in every playbook.
_Avoid_: column kind, column type, data type, field kind

**Column inventory**:
The table a data table starts from: one row per column with its source field, value kind, presentation, filter, and sortability.
_Avoid_: column list, table spec

**Table plan**:
The column inventory plus the data-flow, rendering, filtering, and opt-in choices for one data table, approved before the table is built.

**Column registry**:
The one definition of a data table's columns in the project's code, carrying each column's value kind and flags, read by both the table and the server.
_Avoid_: column config, column defs (for the registry as a whole)

**Kind layer**:
The project's shared set of value presentations, filter controls, and inputs, one per value kind, that every table, form, and details page in the project reuses.
_Avoid_: cell library, renderers

**Filter surface**:
How a data table offers filtering: a chips bar, a facet sidebar, or the filter builder, each a view of the filter tree.
_Avoid_: filter UI, filter bar (for the choice as a whole)

**Opt-in tier**:
A data table feature added only when the table's job needs it and named with its reason: peek, power keyboard, grouping, totals, grid mode, facet sidebar, saved views, or AI filters.
_Avoid_: extra, advanced feature

**Filter tree**:
The one shape every filter on a data table takes: groups joined by and or or, holding conditions of field, operator, and value; chips and the filter builder are views of it.
_Avoid_: filter model, query object

**Exemplar**:
A data table Adnan has built and approved, recorded as the reference the tables playbook and its stack notes are calibrated against.
_Avoid_: golden table, sample

**Details page**:
The page for one record, opened from a data table or a link, that shows what the record is, what relates to it, and what happened to it.
_Avoid_: detail view, show page, record page, entity page, object page

**Page kind**:
Which of four shapes a details page takes: work item, hub record, transaction, or reference row; it decides the layout.

**Record inventory**:
The table a details page starts from: one row per field of the record with its value kind, group, placement, edit surface, and empty-value words.
_Avoid_: field list, attribute list

**Page plan**:
The record inventory plus the page kind, surfaces, sections or tabs, related records, activity, and states for one details page, approved before it is built.

**Details shell**:
The project's shared set of details page parts (header, highlights, field groups, sections, activity, state views) that every details page in the project reuses.
_Avoid_: page template, layout kit

**Highlights**:
The 3 to 6 key facts of a record shown under a details page's title and not repeated below it.
_Avoid_: summary, key facts bar

**Field group**:
A labelled set of a record's fields on a details page, grouped as the create form groups them.
_Avoid_: card, panel

**Rail**:
The narrow side column of a details page that holds status, owner, metadata, and relations beside the main column.
_Avoid_: sidebar, aside

**Edit surface**:
Where a details page field is edited: inline, a picker that commits on select, a section or drawer edit, or a separate edit route.
_Avoid_: edit mode, editor

**Related collection**:
A set of other records linked to the one a details page shows, previewed on the page and linked to the filtered list.
_Avoid_: child list, sub-table

**Inspect section**:
The optional section of a developer record's details page that shows its raw JSON, logs, and events; unrelated to the inspect skill.
_Avoid_: debug panel, raw view

**Peek**:
A details page shown in a side sheet or modal over the list it was opened from, the same component as the full page and addressable by URL.
_Avoid_: preview, quick view, drawer (for the peek itself)

**Router note**:
A playbook reference file for one routing framework, covering record routes, loading, not-found and forbidden states, peek routes, titles, and focus.

## Inspect

**Inspect skill**:
The model-invoked skill that holds Lucy's reviewers and the scan, and judges an implementation against them.
_Avoid_: cop, QA skill, audit

**Reviewer**:
A checklist plus a reviewer prompt for one area, inside the inspect skill, whose findings point at the playbook section that fixes them.
_Avoid_: cop, checker

**Inspection**:
One run of inspect over a scope: the current diff by default, or a named area and paths.
_Avoid_: audit, review pass

**Scan rule**:
One check in the inspect scan, with an id, a severity, the pattern it flags, the guard that limits it, good and bad examples, and a fix-by pointer.
_Avoid_: lint rule, check

**Fix-by pointer**:
The playbook section a finding names as the place where its fix is explained.
_Avoid_: ref, link

**Item**:
The files inspected together as one form, one data table, or one details page.
_Avoid_: unit, target

**Suppression**:
An `inspect-ignore <rule-id>: <reason>` comment on a finding's line or the line above it; one without a reason is itself an error finding.
_Avoid_: ignore, waiver

**Not verified**:
A checklist item an inspection could not decide, such as a browser item when the app cannot run; it is reported, never counted as a pass.

**Not inspected**:
A file the scan could not read, or an item whose review never came back; it is reported, never counted as a pass.

## Look

**Look skill**:
The model-invoked skill that runs an app with a user interface, captures its screens, and judges them against expectations written before the first capture.
_Avoid_: UI gate, visual QA, screenshot skill

**Scenario**:
The steps of one end-to-end flow through the running app, with the expectations each captured screen must meet, written before the run.
_Avoid_: test plan, script, checklist

**Expectation**:
One statement a captured screen must satisfy, judged pass or fail against the screenshot.
_Avoid_: assertion, criterion

**Look run**:
One execution of a scenario, leaving screenshots, the console and network record, and a verdict per expectation under .lucy/.
_Avoid_: visual test, screenshot pass

**Driver**:
What moves the browser during a look run: a Playwright script, or the host's own browser tools. Both leave the same look run record.
_Avoid_: engine, runner, backend

**App profile**:
The record of how to start the project's app, where it listens, when it is ready, and how to reach a test state such as a signed-in test user.
_Avoid_: launch config, environment

**Host browser**:
The driver in which the agent walks a scenario by hand in the host's own browser tools, such as Claude in Chrome. It counts only when it saves each screenshot to a file.
_Avoid_: manual run, browser extension

**Hard signal**:
A console error, an uncaught page error, or a failed request seen during a look run. One its step does not declare fails the run whatever the screens show.
_Avoid_: error, warning, noise

**Verdict**:
The model's judgment of one look run: pass, fail, or not verifiable for each expectation, each with a reason drawn from its screenshot.
_Avoid_: report, result, review

**Compare check**:
One judgment of a Candidate against its Baseline under a Rubric, made when Recast asks whether a screen of the new implementation matches the original.
_Avoid_: parity check (Recast's name for the whole check), visual diff

**Baseline**:
The screenshot a Candidate is compared against, usually of the original app.
_Avoid_: golden, expected image

**Candidate**:
The screenshot of the new implementation that a compare check judges.
_Avoid_: actual image, output

**Rubric**:
The gates one compare check applies to its Candidate: pixel thresholds with the regions to ignore, and the expectations the Judge grades.
_Avoid_: criteria, config, spec

**Judge**:
A model session separate from the one that made the work, shown only the Baseline, the Candidate, and the Rubric's expectations, and asked only to grade them.
_Avoid_: grader, critic, reviewer (inspect's word)
