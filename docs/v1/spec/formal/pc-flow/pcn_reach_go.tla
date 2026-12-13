---- MODULE pcn_reach_go ----
EXTENDS pcn
\* F7-12: 文を返された依頼が、残った実行が止まった後に対応中に進む状態に届くか
NotWarnedGo == ~(\E m \in Msgs : st[m] = "running" \land notes[m] = 1 \land ~LeftIn(Chan(m)))
====
