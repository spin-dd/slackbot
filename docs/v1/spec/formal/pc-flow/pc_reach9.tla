---- MODULE pc_reach9 ----
EXTENDS pcq
\* F7-11: 異常終了で残った local の実行が止まるまで待つ依頼が在る状態に届くか（届けば StopLeftWait が破れる）
StopLeftWait == ~(\E m \in Msgs : st[m] = "waiting" /\ \E w \in Msgs : Chan(w) = Chan(m) /\ cause[w] = "stop" /\ live[w])
====
