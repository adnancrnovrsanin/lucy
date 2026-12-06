# Provenance

Single source.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/wizard

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/wizard
Pin: mattpocock/skills 5da0a4333732cf4228a9a8cdb3559d0032ae96ef skills/engineering/wizard/template.sh
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: SKILL.md whole (what a wizard is, the four-step process: scope, map, author, verify and hand off) and template.sh verbatim, including its example stage.
Changed: description shortened to the human-only trigger; disable-model-invocation: true added, so the skill loads only when typed; unslop pass over SKILL.md (prohibitions rewritten as instructions, colon connectors split, "delightful" cut); template.sh left untouched at the first port, since the skill itself says the library above the STAGES marker is never hand-edited; agents/openai.yaml regenerated with the policy block; LICENSE and this file added; 2026-12-04 template.sh replaced verbatim with the file at upstream main 5da0a4333732cf4228a9a8cdb3559d0032ae96ef (last changed at e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1, through 868c4cf, 49dd158 and e4d08bb, closing #741, #770, #774, #811, #852, #1003, #1041, #1081, #1142, #1220 and #1540), after #770 reproduced on Lucy's copy, which was byte-identical to the pin: the library above the STAGES marker, sourced in bash, ran write_env with `hello world`, `abc #def` and `pa$sword` into a scratch .env, which stored them unquoted, and sourcing that .env ran `world` as a command, left the first value unset, and read the others back as `abc` and `pa`. The new library single-quotes .env values and undoes the quoting when it offers the current value, writes through a symlinked .env and creates a new one at mode 0600, sets the shell variable in write_env, returns failure at EOF instead of looping, reads visible input with Readline, survives tput failures on terminals without dim text, and wraps the example stages in run_wizard so an edit mid-run cannot break a running wizard; tests/wizard-template.test.mjs sources the library the same way and checks that write_env sets each shell variable and that five values, one holding a single quote and one written after it, survive both the current-value read and sourcing the .env in a subshell that first unsets them; 2026-12-06 one local change in _existing: the replacement that turns `'\''` back into a single quote is now a variable, because bash 3.2, macOS's /bin/bash, kept the backslash of the literal `\'` and offered `it\'s` as the current value of `it's`, which tests/wizard-template.test.mjs caught on macOS.

## Tier

user-invoked (tier 3): typed by the user; revisit after real use, upstream ships it model-invoked.
