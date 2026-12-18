---- MODULE pcr_c_cutnoafter ----
(* 陽性対照（AfterNeedsLaunch）: bot が止めた承認の実行を、結果のコメントが無いからと起動できなかったことにして作業の前のままにする（Q-S-086 の読み B）。 *)
EXTENDS pc_report
Mut == "cutnoafter"
====
