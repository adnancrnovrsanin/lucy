# craft-forms eval suite

This suite measures whether the craft skill fires when a task builds a form, and whether the form it produces follows the forms playbook. It also checks that craft stays silent on work that is not a form.

## Cases

| Case | Stack | What it checks |
| --- | --- | --- |
| shadcn-create-invoice | shadcn/ui, Prisma | Field table shown first, control choice per field, no raw date inputs, inspect run |
| heroui-job-application | HeroUI v3 | Multi-step structure with review, HeroUI wiring, inspect run |
| no-data-model | shadcn/ui | With no model, craft proposes a shared schema and field table and asks before writing |
| small-sign-in | shadcn/ui | Small-form rules: autofill attributes, onTouched mode, one generic failure message |
| not-a-form | shadcn/ui | Control case: craft must not fire on a plain helper function |

Every case except not-a-form has a craft-fired grader. Each case is seeded from its fixture directory by setup.sh, which runs only with --scaffold.

## Grader design

An llm judge with `focus: trace` sees only the first 12 and the last 12 lines of a run's trace; the eval replaces the rest with "[…N messages elided…]". The first five or so lines are system lines, so the judge misses a plan or code written mid-run. Grade code with a judge or regex on a file the prompt names. For a property spread across files, as in heroui-job-application, use a trace regex scoped to the agent's own Write and Edit inputs (`"name":"(?:Write|Edit)","input":...`), never a bare trace regex, which also matches the skill text the agent reads. A shown plan, as in shadcn-create-invoice's table-shown, is a trace regex over the agent's text blocks before its first Write or Edit. craft-tables and craft-details follow the same rules.

## Run

```bash
claude plugin eval . --tag craft-forms --scaffold --allow-tools Bash Write Edit --max-cost-usd 15
```

By default each case runs with and without the plugin (ablation with-without), so the report shows craft's effect. Graders of type tool_used on Skill count only for the with-plugin arm.

This spends model tokens on the account that runs it. Run it by hand; nothing in the repo runs it automatically.
