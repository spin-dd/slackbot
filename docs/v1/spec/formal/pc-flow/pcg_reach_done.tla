---- MODULE pcg_reach_done ----
\* 到達の確かめ: m1 が対応中で上限の前に一度読めなくなった後、読み直して結果を返して終わる（F3-29）
EXTENDS pcg
M3 == LET s == <<"m1", "m2", "m3">> IN { s[i] : i \in 1..3 }
NoDoneAfterDown == \lnot (dwn \land st["m1"] = "done" \land attrib["m1"] = "m1")
====
