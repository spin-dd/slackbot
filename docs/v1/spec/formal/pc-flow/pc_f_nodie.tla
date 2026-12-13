---- MODULE pc_f_nodie ----
EXTENDS pc
FairND == /\ \A r \in Msgs : WF_vars(Deliver(r)) /\ WF_vars(Write(r)) /\ WF_vars(Enter(r))
                           /\ WF_vars(Result(r)) /\ WF_vars(Cut(r)) /\ WF_vars(Expire(r)) /\ WF_vars(Reap(r))
          /\ \A c \in Chs : WF_vars(Promote(c))
====
