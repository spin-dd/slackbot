---- MODULE pcs ----
\* Round 6 narrow pass: row 15 / F5-17 (result already returned, exec still live past the time limit and the bot cannot stop it).
\* StuckS(r) = Reap failed: a done/fail local exec stays alive past the limit. It is marked by cause = "stuck" (cause is otherwise "-" for such requests).
\* A stuck exec is a left exec like a timeout-cut one: waiting requests (and ones that enter later) get the notice once (Q-S-051 / decision table 15).
\* NoteS: "ok" = notice on entry and to already-waiting requests when a left exec appears (cut or stuck)
\*        "nostuck" = positive control: the stuck case gives no notice to requests already waiting
EXTENDS pcr

CONSTANTS NoteS

Fin(w) == (st[w] = "done") \/ (st[w] = "fail")
Fin2(w) == (st'[w] = "done") \/ (st'[w] = "fail")
Stuck(w) == Fin(w) /\(cause[w] = "stuck") /\(live[w])
LeftS(c) == LeftR(c) \/ (\E w \in Msgs : Chan(w) = c /\(Local(c)) /\(Stuck(w)))

EnterS(r) == Enter(r) /\(notes' = [notes EXCEPT ![r] = @ + (IF st'[r] = "waiting" THEN (IF LeftS(Chan(r)) THEN 1 ELSE 0) ELSE 0)])

CutS(r) == Cut(r) /\(notes' = IF live'[r]
                               THEN [m \in Msgs |-> IF st[m] = "waiting" /\(Chan(m) = Chan(r)) /\(notes[m] = 0) THEN 1 ELSE notes[m]]
                               ELSE notes)

StuckS(r) ==
  /\(ReapOn)
  /\(Local(Chan(r)))
  /\(Fin(r))
  /\(live[r])
  /\(expired[r])
  /\(cause[r] # "stuck")
  /\(cause' = [cause EXCEPT ![r] = "stuck"])
  /\(notes' = IF NoteS = "nostuck" THEN notes
              ELSE [m \in Msgs |-> IF st[m] = "waiting" /\(Chan(m) = Chan(r)) /\(notes[m] = 0) THEN 1 ELSE notes[m]])
  /\(UNCHANGED <<st, live, posted, late, expired, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>)

ReapS(r) == Reap(r) /\(cause[r] # "stuck")

OtherS(r) == ((Deliver(r) \/ Redeliver(r) \/ Write(r) \/ LaunchFail(r) \/ Post(r) \/ NoResult(r)
              \/ Expire(r) \/ Result(r) \/ ReapS(r)) /\(UNCHANGED notes))

NextS == QuietN
         \/ (\E r \in Msgs : EnterS(r) \/ CutS(r) \/ DieR(r) \/ KillRN(r) \/ StuckS(r) \/ OtherS(r))
         \/ (\E c \in Chs : PromoteN(c))
         \/ StopN

FairS == (\A r \in Msgs : WF_varsN(Deliver(r) /\(UNCHANGED notes)) /\(WF_varsN(Write(r) /\(UNCHANGED notes))) /\(WF_varsN(EnterS(r)))
                          /\(WF_varsN(Result(r) /\(UNCHANGED notes))) /\(WF_varsN(CutS(r)))
                          /\(WF_varsN(Expire(r) /\(UNCHANGED notes))) /\(WF_varsN(DieR(r))) /\(WF_varsN(ReapS(r) /\(UNCHANGED notes)))
                          /\(WF_varsN(KillRN(r))))
         /\(\A c \in Chs : WF_varsN(PromoteN(c)))
SpecS == InitN /\([][NextS]_varsN) /\(FairS)

NoRunWhileLeftS == \A m \in Msgs : st[m] = "running" => ~LeftS(Chan(m))
WaitingWarnedS == \A m \in Msgs : (st[m] = "waiting" /\(LeftS(Chan(m)))) => notes[m] = 1
LeftS2(c) == (\E w \in Msgs : Chan(w) = c /\(Local(c)) /\(st'[w] = "cut") /\(live'[w]))
             \/ (\E w \in Msgs : Chan(w) = c /\(Local(c)) /\(Fin2(w)) /\(cause'[w] = "stuck") /\(live'[w]))
NoticeJustifiedS == [][\A m \in Msgs : notes'[m] # notes[m] => (st'[m] = "waiting" /\(LeftS2(Chan(m))))]_varsN
ReleasedMovesS == \A m \in Msgs : (st[m] = "waiting" /\(~LeftS(Chan(m)))) ~> (st[m] # "waiting")
====
