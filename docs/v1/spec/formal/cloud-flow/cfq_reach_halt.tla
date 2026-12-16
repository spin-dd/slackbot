---- MODULE cfq_reach_halt ----
(* 到達の確かめ: 見回りが、作成の呼び出しの出ていない（課題もコメントも無い）依頼を失敗にした（G1-40 の前の状態）。NoHaltFail が破れる（届く）はず *)
EXTENDS cfq_ok
====
