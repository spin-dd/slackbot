---- MODULE cloud_reach12 ----
EXTENDS cloud
HaltWorkingNext == ~(\E m, n \in Msgs : m # n /\ st[m] = "fail" /\ run[m] = "none" /\ st[n] = "working")
====
