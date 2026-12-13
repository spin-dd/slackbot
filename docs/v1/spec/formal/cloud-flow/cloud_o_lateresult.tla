---- MODULE cloud_o_lateresult ----
EXTENDS cloud
NoFailWithResult == \A m \in Msgs : ~(st[m] = "fail" /\ cm[m] = "marked")
====
