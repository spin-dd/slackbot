---- MODULE cloud_o_order2 ----
\* 観察のモデル（本体の判定に入れない）: cloud_o_order と同じ順で、同じ課題に作業を頼むコメントが 2 本付く（workflow が 2 本）。
EXTENDS cloud
StartRunO(m) ==
  \/ /\ st' = [st EXCEPT ![m] = "working"]
     /\ run' = [run EXCEPT ![m] = "queued"]
     /\ why' = why
  \/ /\ st' = [st EXCEPT ![m] = "fail"]
     /\ why' = [why EXCEPT ![m] = "other"]
     /\ run' = run
  \/ /\ HaltOn
     /\ st' = [st EXCEPT ![m] = "working"]
     /\ run' = run
     /\ why' = why
  \/ /\ HaltOn
     /\ run' = [run EXCEPT ![m] = "queued"]
     /\ st' = [st EXCEPT ![m] = IF st[m] = "wrote" THEN "zwrote" ELSE st[m]]
     /\ why' = why
TwoAsked == \A a, b \in Msgs : (a # b /\ Issue(a) = Issue(b)) => ~(st[a] = "zwrote" /\ run[a] # "none" /\ st[b] = "working" /\ run[b] # "none")
====
