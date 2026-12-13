---- MODULE cloud_reach13 ----
EXTENDS cloud
AheadWait == ~(st["m3"] = "waiting" /\ st["m2"] = "wrote" /\ Working("i1") = {})
====
