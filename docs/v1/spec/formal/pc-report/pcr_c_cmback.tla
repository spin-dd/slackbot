---- MODULE pcr_c_cmback ----
(* 陽性対照（AfterNeedsLaunch）: 結果のコメントが付いたエラー・コメントが付かなかった正常終了の承認を、作業の前に戻す（Q-D-109 の分け方。Q-S-089 で止めた）。 *)
EXTENDS pc_report
Mut == "cmback"
====
