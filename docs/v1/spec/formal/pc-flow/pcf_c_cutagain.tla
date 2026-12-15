---- MODULE pcf_c_cutagain ----
(* 陽性対照: 起動し直したとき、時間の上限で打ち切った依頼にも「打ち切った」を返し直す（request.md:121・F5-27 を壊す）。CutOnce だけを検査する *)
EXTENDS pcf
====
