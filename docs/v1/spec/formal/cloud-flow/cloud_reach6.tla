---- MODULE cloud_reach6 ----
EXTENDS cloud
TimeoutNext == ~(st["m1"] = "fail" /\ run["m1"] = "nostart" /\ st["m2"] = "working")
====
