---- MODULE pc_c_donelive ----
EXTENDS pc
CanRunBroken(c) == Running(c) = {} /\ (~GuardLive \/ ~Local(c) \/ { m \in LiveIn(c) : st[m] # "done" } = {})
====
