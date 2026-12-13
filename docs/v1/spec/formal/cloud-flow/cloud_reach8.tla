---- MODULE cloud_reach8 ----
EXTENDS cloud
TmoCutReach == ~(\E m \in Msgs : st[m] = "cut" /\ run[m] = "tmo")
====
