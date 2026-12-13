---- MODULE pcr ----
\* Round 6 pass 2: request.md state section additions (Q-S-047, Q-S-049).
\* LeftR = a local exec still live while its request is in terminal state cut (cause = stop or timeout, treated the same).
\* KillR = at the next start (stops >= 1) the started bot kills a left exec. Die = it stops by itself.
\* notes = notices returned per request. NoteR:
\*   "entry"  = notice only on the step a request enters waiting (and a left exec exists)
\*   "also"   = entry, and also to requests already waiting when a left exec appears (timeout that cannot stop the exec)
\*   "none" / "always" / "redo" = positive controls (no notice / notice without a left exec / also + notice again when the left exec stops)
EXTENDS pcn

CONSTANTS NoteR

LeftR(c) == \E w \in Msgs : Chan(w) = c \land Local(c) \land st[w] = "cut" \land live[w]

KillR(r) == (stops >= 1) \land Local(Chan(r)) \land live[r] \land (st[r] = "cut")
            \land live' = [live EXCEPT ![r] = FALSE]
            \land UNCHANGED <<st, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

EnterR(r) == Enter(r) \land notes' = [notes EXCEPT ![r] = @ + (IF st'[r] = "waiting"
                                                               THEN (CASE NoteR = "none"   -> 0
                                                                       [] NoteR = "always" -> 1
                                                                       [] OTHER            -> IF LeftR(Chan(r)) THEN 1 ELSE 0)
                                                               ELSE 0)]

CutR(r) == Cut(r) \land notes' = IF (NoteR = "also" \lor NoteR = "redo") \land live'[r]
                                THEN [m \in Msgs |-> IF st[m] = "waiting" \land Chan(m) = Chan(r) \land notes[m] = 0 THEN 1 ELSE notes[m]]
                                ELSE notes

ReleaseR(r) == notes' = IF NoteR = "redo"
                          THEN [m \in Msgs |-> IF st[m] = "waiting" \land Chan(m) = Chan(r) THEN notes[m] + 1 ELSE notes[m]]
                          ELSE notes
DieR(r)  == Die(r) \land ReleaseR(r)
KillRN(r) == KillR(r) \land ReleaseR(r)

OtherR(r) == (Deliver(r) \lor Redeliver(r) \lor Write(r) \lor LaunchFail(r) \lor Post(r) \lor NoResult(r)
              \lor Expire(r) \lor Result(r) \lor Reap(r)) \land UNCHANGED notes

NextR == QuietN
         \lor (\E r \in Msgs : EnterR(r) \lor CutR(r) \lor DieR(r) \lor KillRN(r) \lor OtherR(r))
         \lor (\E c \in Chs : PromoteN(c))
         \lor StopN

FairR == (\A r \in Msgs : WF_varsN(Deliver(r) \land UNCHANGED notes) \land WF_varsN(Write(r) \land UNCHANGED notes) \land WF_varsN(EnterR(r))
                          \land WF_varsN(Result(r) \land UNCHANGED notes) \land WF_varsN(CutR(r))
                          \land WF_varsN(Expire(r) \land UNCHANGED notes) \land WF_varsN(DieR(r)) \land WF_varsN(Reap(r) \land UNCHANGED notes)
                          \land WF_varsN(KillRN(r)))
         \land (\A c \in Chs : WF_varsN(PromoteN(c)))
SpecR == InitN \land [][NextR]_varsN \land FairR

NoRunWhileLeftR == \A m \in Msgs : st[m] = "running" => ~LeftR(Chan(m))
WaitingWarnedR == \A m \in Msgs : (st[m] = "waiting" \land LeftR(Chan(m))) => notes[m] = 1
NoticeJustified == [][\A m \in Msgs : notes'[m] # notes[m] =>
                          (st'[m] = "waiting" \land \E w \in Msgs : Chan(w) = Chan(m) \land Local(Chan(m)) \land st'[w] = "cut" \land live'[w])]_varsN
ReleasedMovesR == \A m \in Msgs : (st[m] = "waiting" \land ~LeftR(Chan(m))) ~> (st[m] # "waiting")
====
