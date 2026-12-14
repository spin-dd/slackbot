---- MODULE pcf_c_stopend ----
(* 陽性対照: bot が止まるとき、結果を返した依頼まで「打ち切った」に書き換える（F5-25・request.md:32 の終わりの状態を書き直さない、を壊す）。StopResult だけを検査する *)
EXTENDS pcf
StopEndRewrite(s) == CASE s = ACC -> LOST [] s \in { WROTE, RUN, DONE } -> CUT [] OTHER -> s
====
