---- MODULE pcf_c_replycut ----
(* 陽性対照: 打ち切った依頼に後から付いた結果のコメントを、見つけたらスレッドに返す（終わりの状態の依頼の印の付いたコメントはスレッドに返さない。request.md:84・F5-18 を壊す）。NoReplyAfterEnd だけを検査する *)
EXTENDS pcf
====
