---- MODULE pcf_c_stopkeep ----
(* 陽性対照: bot が止まるとき、対応中・課題に書いた依頼を打ち切った にせず、そのままにする（request.md:51・F7-5・F7-8・F7-9 を壊す）。StopResult だけを検査する *)
EXTENDS pcf
StopKeep(s) == CASE s = ACC -> LOST [] OTHER -> s
====
