---- MODULE cloud_reach14 ----
EXTENDS cloud
PredStopThenNext == ~(st["m2"] = "fail" /\ why["m2"] = "stop" /\ st["m3"] = "working")
====
