# Provenance

Single source.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/verification-before-completion/SKILL.md

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/verification-before-completion/SKILL.md
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the whole skill: the core principle, the iron law, the gate function, the common failures table, the red flags list, the rationalization table, the key patterns, and the when-to-apply list.
Changed: renamed to verify; description rewritten trigger-first; the checkmark and cross glyphs in Key patterns became the words Right: and Wrong:; the not-equal signs in the rationalization table became words; headings set in sentence case; the section "Substantial work: the evidence is a ledger" added before "When to apply", naming the unlazy gate ledger under .lucy/gates/ as the form of evidence for substantial work. The source has no reference to a tdd skill, so none was rewritten. On 2026-11-30 the shouted emphasis was rewritten in sentence case with the same rules: the iron law line, FULL, WITH, ONLY THEN, MUST FAIL, and ANY; ALWAYS became Always. Step labels such as IDENTIFY and RUN, and the conditions YES and NO, were kept. On 2026-12-04 the red-green pattern line gained a copy of the fixed files before the revert and a `git diff --no-index` of each copy against its file after it, so a revert that did not land cannot pass as proof when the run goes red for another reason. On 2026-12-05 the regression pattern moved from Key patterns into the "Regression test works" row of the common failures table. Its Right sequence now follows "Red-green cycle verified" in the Requires cell, with the git command set as code, and its Wrong line joined the Not sufficient cell without its parentheses. The move lets the P10b ablation remove Key patterns whole while the red-green requirement stays. The common failures table also carries a "UI change done" row, which requires a look run with every expectation passing, no unexpected hard signal, and a fresh fingerprint (ADR-0027).

## Tier

model-invoked (tier 2): the model must apply it unasked before any completion claim.
