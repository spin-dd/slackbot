---- MODULE pcr_r_cutfollow ----
(* 到達の確かめ: bot が止めた承認の後の指示が、続きの依頼として結果を返すところまで届く（届いたら NoCutFollow が破れる。request.md:773・:776。テストケースは F8-8（承認の言葉）・F8-30（止まっていない実行が残るとき））。 *)
EXTENDS pc_report
====
