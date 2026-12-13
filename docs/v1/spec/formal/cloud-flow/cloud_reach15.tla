---- MODULE cloud_reach15 ----
EXTENDS cloud
PredRereadThenWorking == ~(chk["m2"] /\ st["m2"] = "working")
====
