---
type: regex
target: trace
# Code the agent wrote (a Write content or an Edit new_string) shows progress as "Step n of m" or a Stepper, has a review step, and validates per step (RHF trigger, a schema pick, or per-step schemas). Each part may sit in a different file.
pattern: '^(?=[\s\S]*?"name":"(?:Write|Edit)","input":\{[^\n]*?"(?:content|new_string)":"(?:[^"\\\n]|\\.)*?(?:\bStep\b(?:[^"\\\n]|\\.){0,80}?\bof\b|\bStepper\b))(?=[\s\S]*?"name":"(?:Write|Edit)","input":\{[^\n]*?"(?:content|new_string)":"(?:[^"\\\n]|\\.)*?\b[Rr]eview\b)(?=[\s\S]*?"name":"(?:Write|Edit)","input":\{[^\n]*?"(?:content|new_string)":"(?:[^"\\\n]|\\.)*?(?:\btrigger\(|\.pick\(|\b[Ss]tep[A-Za-z]*[Ss]chemas?\b|\bschemaFor[A-Za-z]*\b))'
---
