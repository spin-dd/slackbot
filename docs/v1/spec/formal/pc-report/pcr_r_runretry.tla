---- MODULE pcr_r_runretry ----
(* 到達の確かめ: 作業の途中でエラーで終わり結果のコメントの無い承認の後に、同じスレッドの承認がもう一度の承認として起動されるところまで届く（届いたら NoRunRetry が破れる）。 *)
EXTENDS pc_report
====
