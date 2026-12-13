---- MODULE pc_reach1 ----
EXTENDS pc
AllDone == ~(\A m \in Msgs : st[m] = "done")
====
