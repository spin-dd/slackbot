---- MODULE pc_reach10 ----
EXTENDS pcq
\* F7-10: 異常終了で残った実行が止まった（live でなくなった）後に、起動した後の依頼が対応中に進む状態に届くか
RunAfterKill == ~(stops >= 1 /\ \E m \in Msgs : st[m] = "running" /\ \E w \in Msgs : Chan(w) = Chan(m) /\ cause[w] = "stop" /\ ~live[w])
====
