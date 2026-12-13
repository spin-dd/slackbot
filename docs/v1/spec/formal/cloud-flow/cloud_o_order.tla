---- MODULE cloud_o_order ----
\* 観察のモデル（本体の判定に入れない）: 作業を頼むコメントを先に付け、状態を残す前に処理が止まる順（実装の手順によっては起きる。scope.md の範囲の外の行）。
\* cfg で StartRun をこのモジュールの StartRunO に差し替える。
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
AskedIsWorking == \A m \in Msgs : run[m] # "none" => st[m] \in { "working", "done", "cut", "fail" }
====
