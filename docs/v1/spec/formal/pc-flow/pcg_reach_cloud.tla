---- MODULE pcg_reach_cloud ----
\* 到達の確かめ（pcg_cloud 用）: cloud のチャンネルで、上限の前に結果のコメントが付いたのに、読めずに案内の一文を添えて打ち切る依頼がある
EXTENDS pcg
M2 == LET s == <<"m1", "m3">> IN { s[i] : i \in 1..2 }
NoUnreadCut == \A m \in Msgs : \lnot (nt[m] \land posted[m] \land \lnot late[m])
====
