---- MODULE pcn_reach_warn ----
EXTENDS pcn
\* F7-11: 文を返された依頼が順番待ちにいる状態に届くか
NotWarnedWait == ~(\E m \in Msgs : st[m] = "waiting" \land notes[m] = 1)
====
