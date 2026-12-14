---- MODULE pcg_reach_cut ----
\* 到達の確かめ: 上限の前に結果のコメントが付いたのに、読めずに案内の一文を添えて打ち切る依頼がある（Q-S-056・F5-22）
EXTENDS pcg
M3 == LET s == <<"m1", "m2", "m3">> IN { s[i] : i \in 1..3 }
NoUnreadCut == \A m \in Msgs : \lnot (nt[m] \land posted[m] \land \lnot late[m])
====
