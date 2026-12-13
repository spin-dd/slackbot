---- MODULE cloud_reach1 ----
EXTENDS cloud
AllDone == ~(\A m \in Msgs : st[m] = "done")
====
