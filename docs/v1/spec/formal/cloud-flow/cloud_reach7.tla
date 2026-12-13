---- MODULE cloud_reach7 ----
EXTENDS cloud
EarlyOk == ~(\E m \in Msgs : st[m] = "done" /\ rerun[m] = FALSE /\ cm[m] = "marked" /\ dupR[m] = FALSE)
====
