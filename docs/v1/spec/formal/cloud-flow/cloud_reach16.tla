---- MODULE cloud_reach16 ----
EXTENDS cloud
PredStopInEnter == ~(st["m1"] = "zwrote" /\ ask["m1"] = 1)
====
