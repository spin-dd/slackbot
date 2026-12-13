---- MODULE cloud_reach11 ----
EXTENDS cloud
HaltWorking == ~(\E m \in Msgs : st[m] = "working" /\ run[m] = "none")
====
