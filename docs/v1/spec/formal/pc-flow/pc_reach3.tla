---- MODULE pc_reach3 ----
EXTENDS pc
StuckWait == ~(\E m \in Msgs : st[m] = "cut" /\ live[m] /\ \E w \in Msgs : st[w] = "waiting")
====
