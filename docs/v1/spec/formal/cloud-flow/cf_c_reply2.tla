---- MODULE cf_c_reply2 ----
(* 陽性対照: 終わりの状態の依頼にも、送り直された知らせを受けるたびに終わりの返信を書く（GitHub が同じ知らせを送り直しても、利用者が workflow をやり直しても、スレッドには 1 回だけ。cloud.md:352 を壊す）。
   ReplyOnce だけを検査する *)
EXTENDS cfs
====
