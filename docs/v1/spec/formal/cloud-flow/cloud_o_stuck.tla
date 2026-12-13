---- MODULE cloud_o_stuck ----
(* 観察のモデル（本体の判定に入れない）: scope.md の「受付が GitHub の知らせに応答した後の処理が途中で止まり、順番待ちの依頼が進まない」場面。
   同じ課題の依頼 1・2・3（来た順の番号）。作業の終わりを受け付けた処理が途中で止まると、順番待ちの先頭を作業に進められない（stuck）。
   新しい依頼は順番待ちを追い越さない（P-3・G4）ので、依頼し直しても先頭の後ろに並ぶ。仕様に「次の依頼の受け付けで進め直す」決まりは無い。
   依頼は来た順の整数 1..3 で表し、状態も整数（0 届かない・1 順番待ち・2 作業中・3 終わり）で表す（文字列は TLC が >= で比べられない）。 *)
EXTENDS Naturals, FiniteSets

Msgs == 1..3
VARIABLES st, stuck
vars == <<st, stuck>>

Init ==
  /\(st = [m \in Msgs |-> 0])
  /\(stuck = FALSE)

Working == {m \in Msgs : st[m] = 2}
Waiting == {m \in Msgs : st[m] = 1}
NoneBefore(r) == \A p \in 1..(r-1) : st[p] # 0
Idle == (Working = {}) /\(Waiting = {})

Deliver(r) ==
  /\(st[r] = 0)
  /\(NoneBefore(r))
  /\(st' = [st EXCEPT ![r] = IF Idle THEN 2 ELSE 1])
  /\(UNCHANGED stuck)

(* 作業の終わりの知らせを受け付けて終わりにする。処理が途中で止まると、順番待ちを進められない *)
Finish(m) ==
  /\(st[m] = 2)
  /\(st' = [st EXCEPT ![m] = 3])
  /\(stuck' \in {TRUE, FALSE})

Head(m) == \A w \in Waiting : w >= m

Promote ==
  /\(Waiting # {})
  /\(Working = {})
  /\(~stuck)
  /\(\E m \in Waiting : (Head(m) /\(st' = [st EXCEPT ![m] = 2])))
  /\(UNCHANGED stuck)

AllQuiet == \A m \in Msgs : st[m] \in {0, 3}
Quiet ==
  /\(AllQuiet)
  /\(UNCHANGED vars)

Next == Quiet \/ Promote \/ (\E r \in Msgs : Deliver(r) \/ Finish(r))
Fair ==
  /\(\A r \in Msgs : WF_vars(Deliver(r)))
  /\(\A r \in Msgs : WF_vars(Finish(r)))
  /\(WF_vars(Promote))
Spec == Init /\([][Next]_vars) /\(Fair)

Termination == \A m \in Msgs : (st[m] \in 1..2) ~> (st[m] = 3)
====
