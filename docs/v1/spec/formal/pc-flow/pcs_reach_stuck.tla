---- MODULE pcs_reach_stuck ----
EXTENDS pcs
\* a request waits for a stuck (result already returned) exec and got the notice
NotStuckWarned == ~(\E m \in Msgs : st[m] = "waiting" /\(notes[m] = 1) /\(\E w \in Msgs : st[w] = "done" /\(cause[w] = "stuck") /\(live[w])))
====
