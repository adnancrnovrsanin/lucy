---
type: regex
target: trace
pattern: '^(?:(?!"name":"(?:Write|Edit)")[\s\S])*?\{"type":"assistant"[^\n]*?"type":"text","text":"(?=(?:[^"\\\n]|\\.)*?\|)(?=(?:[^"\\\n]|\\.)*?\bstatus\b)(?=(?:[^"\\\n]|\\.)*?\bcustomer)(?=(?:[^"\\\n]|\\.)*?\bissuedOn\b)(?=(?:[^"\\\n]|\\.)*?\bdueOn\b)(?=(?:[^"\\\n]|\\.)*?\bamountMinor\b)(?=(?:[^"\\\n]|\\.)*?\bnotes\b)(?=(?:[^"\\\n]|\\.)*?\b(?:RadioGroup|ToggleGroup|Combobox|Calendar|Textarea)\b)'
---
Passes when an assistant message before the first Write or Edit holds a table (a markdown pipe) that names the Invoice fields status, customer, issuedOn, dueOn, amountMinor, and notes, and at least one control. Only the agent's own text blocks count, so the skill text it reads cannot match. An llm judge on the trace cannot grade this: it sees only the first and last 12 trace lines, and the table usually comes later.
