---- MODULE pc_reach4 ----
EXTENDS pc
PromotedAfterWait == ~(\E m \in Msgs : st[m] = "running" /\ stamp[m] > 0 /\ \E w \in Msgs : w # m /\ st[w] = "done" /\ stamp[w] > 0 /\ stamp[w] < stamp[m])
====
