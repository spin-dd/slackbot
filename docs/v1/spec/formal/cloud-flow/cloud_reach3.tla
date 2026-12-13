---- MODULE cloud_reach3 ----
EXTENDS cloud
Queued == ~(\E m \in Msgs : st[m] = "waiting")
====
