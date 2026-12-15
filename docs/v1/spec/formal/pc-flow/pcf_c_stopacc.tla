---- MODULE pcf_c_stopacc ----
(* 陽性対照: bot が止まるとき、受け付けた依頼を拾わない にせず、そのままにして起動した後に進める（request.md:215・Q-S-003 を壊す）。StopResult だけを検査する *)
EXTENDS pcf
StopAccKeep(s) == CASE s \in { WROTE, RUN } -> CUT [] OTHER -> s
====
