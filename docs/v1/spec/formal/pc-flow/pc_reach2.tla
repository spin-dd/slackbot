---- MODULE pc_reach2 ----
EXTENDS pc
Queued == ~(\E m \in Msgs : st[m] = "waiting")
====
