---- MODULE pcg_c_wait ----
\* 陽性対照: 読めなければ読めるまで待つ（Q-S-056 の A。UnreadCut = FALSE）。打ち切りも順番待ちも止まる
EXTENDS pcg
M3 == LET s == <<"m1", "m2", "m3">> IN { s[i] : i \in 1..3 }
====
