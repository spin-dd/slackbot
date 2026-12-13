---- MODULE cloud_reach10 ----
EXTENDS cloud
PatrolWrote == ~(\E m \in Msgs : st[m] = "fail" /\ why[m] = "stop" /\ issueN[m] + comN[m] >= 1)
====
