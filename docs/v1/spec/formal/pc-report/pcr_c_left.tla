---- MODULE pcr_c_left ----
(* 陽性対照（OneActivePerChannel）: 止まっていない実行を動いている依頼に数えない。止まっていない実行のあるチャンネルで別の依頼が動き出すはず。 *)
EXTENDS pc_report
====
