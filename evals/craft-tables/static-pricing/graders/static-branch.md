---
type: regex
target: trace
match: not_contains
# The static-table branch skips the column inventory: no message of the agent's own lists columns with the inventory's value kinds or mobile priority. Only assistant text blocks count, so the skill text the agent reads cannot match.
pattern: '\{"type":"assistant"[^\n]*?"type":"text","text":"(?:[^"\\\n]|\\.)*?\b(?:[Vv]alue kinds?|[Mm]obile priority)\b'
---
