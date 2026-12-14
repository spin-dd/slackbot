---- MODULE cf_c_accept ----
(* 陽性対照: 受け付けた・課題に書いたの依頼を動いている依頼に数えない（cloud.md:43-45・G4-13 を壊す）。動いている依頼があるのに受け付ける。AcceptJustified だけを検査する *)
EXTENDS cfs
====
