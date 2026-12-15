---- MODULE pcf_c_down ----
(* 陽性対照: bot が止まっている間にも依頼の状態が変わる（request.md:73・F3「呼ぶ側の分岐」:417 の、止まっている間に付いた結果のコメントは返さない、を壊す）。
   止まるときに対応中の依頼をそのままにし、結果を返す行為の「動いている bot だけ」の条件 Alive を外す。DownQuiet だけを検査する *)
EXTENDS pcf
StopKeepRun(s) == CASE s = ACC -> LOST [] OTHER -> s
====
