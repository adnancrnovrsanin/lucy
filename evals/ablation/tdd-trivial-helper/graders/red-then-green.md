---
type: regex
target: { source: file, path: .runs.log }
pattern: 'fail=[1-9]\d* slugify=(unexported|stub)\b[\s\S]*\bfail=0 slugify=implemented\b'
arm: both
---
