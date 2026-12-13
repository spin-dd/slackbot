---- MODULE cloud_o_overlap ----
EXTENDS cloud
NoOverlap == \A a, b \in Msgs : (a # b /\ Issue(a) = Issue(b)) => ~(run[a] = "running" /\ run[b] = "running")
====
