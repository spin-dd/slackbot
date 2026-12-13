---- MODULE pc_reach8 ----
EXTENDS pc
\* 先に届いた依頼が課題を作れずに失敗したら、後に届いた依頼は待たずに対応中に進む
FailThenRun == ~(\E m, w \in Msgs : st[m] = "fail" /\ cause[m] = "issue" /\ st[w] = "running" /\ stamp[m] < stamp[w])
====
