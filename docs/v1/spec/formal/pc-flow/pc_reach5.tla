---- MODULE pc_reach5 ----
EXTENDS pc
DoneLiveWait == ~(\E m \in Msgs : st[m] = "done" /\ live[m] /\ \E w \in Msgs : st[w] = "waiting")
====
