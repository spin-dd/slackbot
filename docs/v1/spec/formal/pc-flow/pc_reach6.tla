---- MODULE pc_reach6 ----
EXTENDS pc
HungAll == Msgs
ReapedDone == ~(\E m \in Msgs : st[m] = "done" /\ ~live[m] /\ stops = 0)
====
