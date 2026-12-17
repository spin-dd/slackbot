---- MODULE pcr_c_lreason ----
(* 陽性対照（DeclineReason）: 残った実行だけが理由でも「前の実行が止まっていない」でなく「断った」を返す。 *)
EXTENDS pc_report
====
