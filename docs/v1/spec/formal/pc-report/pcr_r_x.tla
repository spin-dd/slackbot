---- MODULE pcr_r_x ----
(* 到達の確かめ: 課題が紐づいた後に、別のスレッドの指示が断られるところまで届く。 *)
EXTENDS pc_report
NoXDeclined == ~((bound["I"] # "-") /\ (\E m \in Msgs : (inst[m] = "declined") /\ (LinkOf(ThreadOf(m)) = "I") /\ (ThreadOf(m) # bound["I"])))
====
