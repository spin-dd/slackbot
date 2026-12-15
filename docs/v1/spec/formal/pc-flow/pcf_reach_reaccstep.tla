---- MODULE pcf_reach_reaccstep ----
(* 到達の確かめ F1-9・F1-26: 課題を作れずに失敗した発言の再送が受け付け直される歩（TerminalStable の例外の歩）。時相の性質で書く *)
EXTENDS pcfr
NoReacceptStep == [][~(\E m \in Msgs : (st[m] = FAIL) /\(why[m] = ISSUE) /\(st'[m] \in { ACC, REF }))]_vars
====
