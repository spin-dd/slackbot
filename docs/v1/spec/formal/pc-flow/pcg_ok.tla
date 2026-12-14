---- MODULE pcg_ok ----
EXTENDS pcg
M3 == LET s == <<"m1", "m2", "m3">> IN { s[i] : i \in 1..3 }
====
