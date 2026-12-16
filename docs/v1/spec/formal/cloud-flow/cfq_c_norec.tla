---- MODULE cfq_c_norec ----
(* 陽性対照: 見回りが失敗にした後に作成が戻ったとき、立った課題（コメント）を記録に残さない（cloud.md:130・:433 を壊す）。LateRecorded が破れるはず *)
EXTENDS cfq
====
