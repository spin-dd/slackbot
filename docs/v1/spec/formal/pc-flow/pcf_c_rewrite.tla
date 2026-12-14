---- MODULE pcf_c_rewrite ----
(* 陽性対照: 止まるときに、結果を返した依頼まで「打ち切った」に書き換える（request.md の F5-25: 打ち切った・止まる・起動し直しで終わりの状態を書き直さない、を壊す）。TerminalStable が破れるはず *)
EXTENDS pcf
StopRewrite(s) == CASE s = ACC -> LOST [] s \in { WROTE, RUN, DONE } -> CUT [] OTHER -> s
====
