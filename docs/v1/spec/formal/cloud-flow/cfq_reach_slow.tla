---- MODULE cfq_reach_slow ----
(* 到達の確かめ: 待つ時間を過ぎる前に作成が先に戻り、その後に見回りが失敗にする歩（LateOk が使えない側。NoSlowFail が破れる（届く）はず） *)
EXTENDS cfq
====
