---- MODULE pcr_reach_kill ----
EXTENDS pcr
\* after a restart, a request runs while a timeout-cut exec of the earlier run no longer lives
NotKilledTmoThenRun == ~(stops >= 1 \land (\E m \in Msgs : st[m] = "running") \land (\E w \in Msgs : cause[w] = "timeout" \land st[w] = "cut" \land ~live[w]))
====
