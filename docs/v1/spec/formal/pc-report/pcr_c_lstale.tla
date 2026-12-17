---- MODULE pcr_c_lstale ----
(* 陽性対照（DeclineReason）: 依頼が終わりの状態に入った後（残った実行が無い）も動いている依頼があるとして断る。 *)
EXTENDS pc_report
====
