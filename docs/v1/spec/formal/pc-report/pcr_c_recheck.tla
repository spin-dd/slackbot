---- MODULE pcr_c_recheck ----
(* 陽性対照（NoStaleLaunch）: 起動の直前の読み直しをしない。承認した計画と違う計画で作業を始めるはず。 *)
EXTENDS pc_report
====
