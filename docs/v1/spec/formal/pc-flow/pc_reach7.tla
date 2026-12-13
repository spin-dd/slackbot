---- MODULE pc_reach7 ----
EXTENDS pc
\* 先に届いた依頼が「課題に書いた」にいて、何も動いていないのに、後に届いた依頼が順番待ちに入る（追い越さない）
PendWait == ~(\E m, w \in Msgs : st[w] = "waiting" /\ Chan(m) = Chan(w) /\ stamp[m] < stamp[w] /\ st[m] = "wrote" /\ Running(Chan(w)) = {} /\ LiveIn(Chan(w)) = {})
====
