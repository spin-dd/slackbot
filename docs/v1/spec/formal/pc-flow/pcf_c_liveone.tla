---- MODULE pcf_c_liveone ----
(* 陽性対照: local で止まっていない実行を動いている依頼に数えない（request.md:44・:62-65 を壊す）。止まっていない実行があるのに次の依頼が対応中に進み、実行が 2 件になる。LiveAtMostOne だけを検査する *)
EXTENDS pcf
====
