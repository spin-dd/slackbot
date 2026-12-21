---- MODULE pcr_c_cutback ----
(* 陽性対照（AfterNeedsLaunch）: bot が止めた承認の実行（時間の上限・打ち切り・再起動）を、結果のコメントが無いからと作業の前に戻す（Q-S-086 の読み B。Q-S-089 で止めた）。 *)
EXTENDS pc_report
Mut == "cutback"
====
