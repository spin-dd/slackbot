---- MODULE pcr_c_launchafter ----
(* 陽性対照（AfterNeedsLaunch）: 承認で Claude Code を起動した時点で作業の後に進める（終わるまで待たない。Q-D-109 の前の読み）。 *)
EXTENDS pc_report
Mut == "launchafter"
====
