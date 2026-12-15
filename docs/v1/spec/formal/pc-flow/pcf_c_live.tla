---- MODULE pcf_c_live ----
(* 陽性対照: 止まっていない local の実行を動いている依頼に数えない（request.md:44・:62-65 を壊す） *)
EXTENDS pcf
====
