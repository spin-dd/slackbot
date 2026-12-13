---- MODULE cloud_reach5 ----
EXTENDS cloud
OkNoResult == ~(\E m \in Msgs : st[m] = "fail" /\ run[m] = "ok")
====
