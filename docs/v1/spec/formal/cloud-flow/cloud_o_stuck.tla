---- MODULE cloud_o_stuck ----
\* 観察のモデル（本体の判定に入れない）: scope.md の「受付が GitHub の知らせに応答した後の処理が途中で止まり、順番待ちの依頼が進まない」場面。
\* 同じ課題の依頼 m1・m2・m3（来た順）。作業の終わりを受け付けた処理が途中で止まると、順番待ちの先頭を作業に進められない（stuck）。
\* 新しい依頼は順番待ちを追い越さない（P-3・G4）ので、依頼し直しても先頭の後ろに並ぶ。仕様に「次の依頼の受け付けで進め直す」決まりは無い。
EXTENDS Naturals, FiniteSets

Msgs == {"m1", "m2", "m3"}
VARIABLES st, stuck
vars == <<st, stuck>>

Init == st = [m \in Msgs |-> "none"] /\ stuck = FALSE

Working == {m \in Msgs : st[m] = "working"}
Waiting == {m \in Msgs : st[m] = "waiting"}
Prev(r) == IF r = "m1" THEN {} ELSE IF r = "m2" THEN {"m1"} ELSE {"m1", "m2"}

Deliver(r) ==
  /\ st[r] = "none" /\ \A p \in Prev(r) : st[p] # "none"
  /\ st' = [st EXCEPT ![r] = IF Working = {} /\ Waiting = {} THEN "working" ELSE "waiting"]
  /\ UNCHANGED stuck

\* 作業の終わりの知らせを受け付けて終わりにする。処理が途中で止まると、順番待ちを進められない
Finish(m) ==
  /\ st[m] = "working"
  /\ st' = [st EXCEPT ![m] = "done"]
  /\ stuck' \in {TRUE, FALSE}

Promote ==
  /\ Waiting # {} /\ Working = {} /\ ~stuck
  /\ \E m \in Waiting : /\ \A w \in Waiting : w >= m
                        /\ st' = [st EXCEPT ![m] = "working"]
  /\ UNCHANGED stuck

Quiet == /\ \A m \in Msgs : st[m] \in {"none", "done"} /\ UNCHANGED vars
Next == Quiet \/ Promote \/ \E r \in Msgs : Deliver(r) \/ Finish(r)
Spec == Init /\ [][Next]_vars /\ \A r \in Msgs : WF_vars(Deliver(r)) /\ WF_vars(Finish(r))
                 /\ WF_vars(Promote)

Termination == \A m \in Msgs : (st[m] \in {"waiting", "working"}) ~> (st[m] = "done")
====
