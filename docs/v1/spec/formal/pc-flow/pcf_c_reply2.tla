---- MODULE pcf_c_reply2 ----
(* 陽性対照: 同じ結果のコメントを 2 回読んだとき、2 回目でもスレッドに結果を返す（F3-5・request.md:404 を壊す）。ReplyOnce だけを検査する *)
EXTENDS pcf
====
