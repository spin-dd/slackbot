---- MODULE pcg_c_silent ----
\* 陽性対照: 読めずに打ち切っても案内の一文を添えない（NoteOn = FALSE）。結果のコメントがあるのに黙って打ち切る
EXTENDS pcg
M3 == LET s == <<"m1", "m2", "m3">> IN { s[i] : i \in 1..3 }
====
