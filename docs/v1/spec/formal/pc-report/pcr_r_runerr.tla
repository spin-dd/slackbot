---- MODULE pcr_r_runerr ----
(* 到達の確かめ: 承認で起動した Claude Code が自分でエラーで終わり、結果のコメントも無く、作業の前のままで失敗するところまで届く（届いたら NoRunErr が破れる）。 *)
EXTENDS pc_report
====
