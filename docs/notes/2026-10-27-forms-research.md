# Forms playbook: research synthesis

Date: 2026-10-27. Input for the brainstorm and spec of Lucy's `craft` skill, first playbook forms. This synthesis is the kept record of that research; the per-source reports and the brief were working notes and were not kept. What was built is in [the craft forms spec](../superpowers/specs/2026-10-27-craft-forms-playbook-design.md); each skill's PROVENANCE.md names the sources it took text from.

## Decisions already made by Adnan

- `craft` is one model-invoked umbrella skill with a reference file per domain. ADR-0003 is amended to raise the tier 2 ceiling from 14 to 15 (later 16, ADR-0009). Every later domain shares that one slot.
- Concrete stack notes for shadcn/ui, HeroUI web, and HeroUI Native. Everything else gets the general procedure only.
- Input help: free and keyless by default. Anything that needs a key, costs money, or sends user data to a third party is proposed and asked about first.
- This round builds forms only. Failures seen elsewhere are logged to pick the next domain (tables came next).
- Multi-step by heuristic: more than about 8 visible fields, 3 or more logical groups, or conditional branches.
- The field table (model field, control, validation) is shown for approval only for larger forms; small forms go straight to code with the table in the reply.
- Proof is a checklist plus a dependency-free Node scan script.
- Take the best of every source (form-builder treated as MIT), adapt rather than vendor whole.

## Sources and what each contributes

| Source | Adoption | License | Contributes |
|---|---|---|---|
| danielmeppiel/form-builder @ 6be19fc | 3 stars | MIT (stated in text only) | Six small ideas: onBlur/onChange timing (superseded), schema at module level and inferred type, setError for server field errors, aria wiring, autoComplete tokens, reset after success |
| ancoleman building-forms @ 76551b7 | 525 stars | MIT | Option-count decision helpers, anti-pattern lists, per-step validation strategy, draft restore rules, conditional field rules, async check practices. Code is broken; ideas only |
| secondsky (ex jezweb) react-hook-form-zod @ 8837836 | ~1080 stars upstream | MIT | Server error to field mapping with root fallback, one error envelope, empty string to undefined/null, edit-form reset, array min/max driving Add/Remove, per-step trigger, shouldUnregister default. Bad templates become our negative test fixtures |
| vantezzen/autoform @ 212cc51 | ~3500 stars | MIT | Override precedence (explicit > schema kind > rule), ParsedField as the field inventory, adapter contract of seven slots as the skeleton for stack notes, label precedence, coercion vs defaults |
| shadcn-ui/ui docs @ 96da9cc | 127K stars | MIT | Field + form library binding table, FieldError contract, date picker recipes per data shape, timezone and locale rules, Combobox API (Base UI), Base vs Radix caveat, server-action patterns |
| vercel-labs/web-interface-guidelines @ 434b7f9 | ~1050 stars | MIT | The submit, autofill, paste, trim, focus, locale, unsaved-changes rules and 12 scan seeds |
| HeroUI web 3.2.6, Native 1.0.11, React Aria 1.21.1 | 31K stars | Apache-2.0 (Pro: proprietary, ideas only) | Control matrix per platform, React Aria validation model, RHF recipe, @internationalized/date conversion table, Native Pro value shapes, async list recipe, 13 pitfalls |
| marketingskills cro/signup @ 17772c7 | 57K stars, 91K installs | MIT | Field cost audit, multi-step thresholds for acquisition forms, step design, success state, password UX, lookup fallback rule |
| better-accessibility (krehel) @ 592aedc | 30K installs | MIT | Pending button via aria-disabled, announcement ladder, live region and toast rules, severity calibration, type/inputmode table, drag alternative |
| ui-ux-pro-max @ 28b3b8d | 141K stars, 417K installs | MIT | Rule record shape for the scanner (with good/bad fixtures), focusable error summary, WCAG 2.2 3.3.7 and 3.3.8 |
| designer-skills form-design (Owl) @ 9a6930c | 3K stars | MIT | Option cutoff at 5, review step for high-stakes forms, no preselected consent, test with real data |
| ibelick fixing-accessibility @ 59193a7 | 22K installs | MIT | Never bring in a second UI library; use established primitives |
| vibeeval, omer-metin, TerminalSkills, aj-geddes | small | MIT / Apache-2.0 | Guidelines list (terminal), anti-pattern record shape (omer), 19 scan candidates from agent-default bugs |
| GOV.UK Design System | authoritative | OGL v3.0 (ideas only, attribution) | One thing per page, check answers as the review step, error summary mechanics, error message templates, field rules (names, dates, phone, address, password, card), maxlength correction |
| web.dev form articles | authoritative | CC BY 4.0 | Sign-in, sign-up, address and payment field rules |
| WHATWG autofill | normative | CC BY 4.0, BSD-3 for code | The complete token table and element allow-list, copied verbatim |

## Conflicts the sources settle

- Option count: RadioGroup or ToggleGroup for 5 or fewer options, Select from 6, Combobox once the list is past scanning (HeroUI's agent guidance puts Select at about 30 at most). Two options that mean on/off are a Checkbox or Switch.
- Submit is never disabled while waiting for valid input. During the request: a pending state with the label kept, repeat clicks ignored, aria-disabled rather than native disabled where the library allows. Idempotency key for payments and sends.
- Field errors are tied with aria-describedby, not role="alert". The announcement ladder (krehel) decides everything else.
- No keystroke masking or filtering; normalize and format on blur.
- No `type="number"` for codes, phone, card, postal code, or money. Money is text with inputmode decimal and Intl formatting.
- No `maxLength` on text and password inputs (GOV.UK): show a character count and validate after normalizing. This reverses the shadcn docs' "mirror constraints into attributes" for length only.
- No confirm-email field. Confirm-password only when the product insists.
- Never preselect consent, terms, or marketing opt-ins.
- Account existence is never revealed on login and reset forms; on signup it is a product decision to ask about.
- shadcn snippets for Select, Checkbox, RadioGroup, Switch drop `ref` and `onBlur`; our recipes forward both.
- HeroUI with a form library needs `validationBehavior="aria"`; errors render through `FieldError`, since v3 has no `errorMessage` prop.
- Read `base` from components.json before reusing any shadcn snippet. Unverified claim to check: shadcn CLI v4 may have a third base (aria) and default to Base UI.

## Conflicts decided by Adnan (round 3, 2026-10-27)

1. Validation timing depends on form size, and every size revalidates live after the first check:
   - Small forms: first check on blur (React Hook Form `mode: onTouched`).
   - Medium forms: first check on submit (`mode: onSubmit`, `reValidateMode: onChange`).
   - Large forms: first check when the user finishes a section, then live. In a multi-step form that is the step's Continue; in a long single-page form it is focus leaving a fieldset (trigger that section's fields).
   - In every size: character overflow, debounced async checks after entry, and non-blocking warnings may show early.
   - Size bands to confirm in the spec. Proposal: small up to 4 visible fields, medium 5 to 8, large above 8 or with 3 or more sections.
2. Error summary for larger forms: multi-step and long forms get a focused summary at the top, each entry a link that moves focus to its field. Short forms focus the first invalid field. Inline errors always.
3. Memorable dates (date of birth) on shadcn: three day, month, and year inputs in a FieldSet, following GOV.UK (`inputmode="numeric"`, `bday-day`, `bday-month`, `bday-year`, no auto-advance, example hint). On HeroUI the segmented DateField fills the same role. Near-term dates (bookings, deadlines) use the library picker.
4. Progress: a "Step n of m" caption with the section title by default. A full Stepper only for short, fixed, linear flows without branches.

The skill shape, the forms procedure, and the open items this research left for the build were settled in the spec linked above.
