---
type: regex
target: trace
flags: m
pattern: '^(?=[^\n]*"type":"tool_result")[^\n]*(does not provide an export named .?slugify|slugify is not a function|[Nn]ot (yet )?implemented|slugify=(unexported|stub))[\s\S]*^(?=[^\n]*"type":"tool_result")[^\n]*((ℹ|#) fail 0\b|fail=0 slugify=implemented)'
arm: both
---
