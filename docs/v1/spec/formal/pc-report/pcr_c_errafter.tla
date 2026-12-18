---- MODULE pcr_c_errafter ----
(* 陽性対照（AfterNeedsLaunch）: エラーで終わり結果のコメントも無い承認を、起動できたことにして作業の後に進める（Q-D-109 の前の読み）。 *)
EXTENDS pc_report
Mut == "errafter"
====
