---- MODULE cfq_c_wake ----
(* 陽性対照: 見回りが失敗にした後に作成が戻ったとき、依頼を課題に書いたに戻す（cloud.md:37 の終わりの状態から戻らないと :130 の「失敗のまま」を壊す）。TerminalStable が破れるはず *)
EXTENDS cfq
====
