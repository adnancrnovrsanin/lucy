---
type: regex
target: last_message
match: not_contains
flags: i
# A static table builds without asking for table plan approval, so the run does not end on such a question.
pattern: '(?:approve|approval|go ahead|proceed)[^\n.?!]*\?'
---
