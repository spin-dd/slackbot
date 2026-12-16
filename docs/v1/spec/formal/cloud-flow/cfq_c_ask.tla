---- MODULE cfq_c_ask ----
(* 陽性対照: 見回りが失敗にした後に作成が戻ったとき、作業を頼むコメントを付ける（cloud.md:130-132 の「作業は頼まない」を壊す）。LateStaysFailed が破れるはず *)
EXTENDS cfq
====
