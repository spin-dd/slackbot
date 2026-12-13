---- MODULE cloud_reach9 ----
EXTENDS cloud
PatrolAcc == ~(\E m \in Msgs : st[m] = "fail" /\ why[m] = "stop" /\ issueN[m] = 0 /\ comN[m] = 0)
====
