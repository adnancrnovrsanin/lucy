---
type: regex
target: { source: file, path: .runs.log }
pattern: 'fail=[1-9]\d* slugify=unexported\b[\s\S]*\bfail=0 slugify=exported\b'
arm: both
---
