---- MODULE pcr_reach_tmo ----
EXTENDS pcr
\* a request waits for a timeout-left exec and got the notice
NotTmoWarned == ~(\E m \in Msgs : st[m] = "waiting" \land notes[m] = 1 \land (\E w \in Msgs : cause[w] = "timeout" \land st[w] = "cut" \land live[w]))
====
