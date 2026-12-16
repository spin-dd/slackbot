---- MODULE cfq_c_reply ----
(* 陽性対照: 見回りが失敗にした後に作成が戻ったとき、スレッドに終わりの返信をもう 1 回書く（cloud.md:132 の「スレッドには何も足さない」を壊す）。ReplyOnce が破れるはず *)
EXTENDS cfq
====
