---- MODULE pcr_c_errback ----
(* 陽性対照（AfterNeedsLaunch）: エラーで終わり結果のコメントも無い承認を、起動できなかったとして作業の前に戻す（Q-D-109・Q-S-086 の分け方。Q-S-089 で止めた）。 *)
EXTENDS pc_report
Mut == "errback"
====
