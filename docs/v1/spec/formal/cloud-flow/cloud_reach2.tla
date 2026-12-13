---- MODULE cloud_reach2 ----
EXTENDS cloud
Parallel == ~(st["m1"] = "working" /\ st["m4"] = "working")
====
