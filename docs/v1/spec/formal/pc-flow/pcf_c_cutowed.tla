---- MODULE pcf_c_cutowed ----
(* 陽性対照: 止まるときにスレッドへ返せなかった依頼に、次の起動で「打ち切った」を返そうとしない（request.md:69・F7-6・F7-8 を壊す）。CutOwed だけを検査する *)
EXTENDS pcf
====
