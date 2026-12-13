---- MODULE cloud_reach4 ----
EXTENDS cloud
CutThenNext == ~(st["m1"] = "cut" /\ st["m2"] = "working")
====
