---- MODULE pcr_r_nocm ----
(* 到達の確かめ: 正常に終わったが結果のコメントが付かなかった承認が、失敗したまま作業の後になるところまで届く（届いたら NoNoCmAfter が破れる。F8-95）。 *)
EXTENDS pc_report
====
