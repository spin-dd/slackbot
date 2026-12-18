---- MODULE pcr_r_errcm ----
(* 到達の確かめ: エラーで終わったが結果のコメントが付いた承認が、失敗したまま作業の後になるところまで届く（届いたら NoErrCmAfter が破れる。F8-91）。 *)
EXTENDS pc_report
====
