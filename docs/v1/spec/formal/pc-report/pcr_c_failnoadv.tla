---- MODULE pcr_c_failnoadv ----
(* 陽性対照（AfterNeedsLaunch）: 起動の直前の読み直しを通ったのに Claude Code を起動できず失敗した承認を、作業の前のままにする（Q-D-109 の分け方。Q-S-089 で止めた）。 *)
EXTENDS pc_report
Mut == "failnoadv"
====
