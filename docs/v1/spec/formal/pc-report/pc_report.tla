---- MODULE pc_report ----
(* F8 報告スレッドの指示を受け付ける（PC の形・local のチャンネル）の状態の遷移。
   報告スレッドの紐づけ（紐づいていない → 作業の前 → 作業の後。最初の指示が課題に書く前に失敗したら紐づけを外す）、
   1 件の課題に 1 本のスレッド、承認した計画の記録（承認を受け付けた時）と起動の直前の読み直し、
   同じチャンネルの動いている依頼（止まっていない実行を含む）との排他、断るときは課題に書かず作業を頼まない、
   同じ発言の再送、bot の再起動を、性質の水準で形式化する。
   構成は Conf で選ぶ。
     "race": 報告スレッド R1（チャンネル C1）と R2（チャンネル C2）が同じ課題 I をリンクする。最初の指示が競う。
     "mix" : R1（C1・課題 I）と、bot が立てた課題 J のスレッド B（C1）と、課題 J をリンクする報告スレッド R3（C2）。
     "one" : 報告スレッド R1 だけ（計画の修正・承認・承認の後に計画が変わる）。
   発言の種類は "edit"（「この計画で進めて」を含まない）・"approve"（含む）・"follow"（bot が立てた課題のスレッドの続きの依頼）。
   計画の中身は <<計画のコメントの数, 最新の計画のコメントの編集の回数, 課題の本文の版>>。起動の直前の読み直しは承認した計画の全部（別のコメントか・中身か・課題の本文）を比べる（request.md の F8「起動する直前」）。
   計画のコメントが足されるのは、計画の修正の依頼が結果を返したときだけ（打ち切った・失敗した依頼に後から付いたコメントは数えない）。
   実行が止まらず残る（left）のは、結果を返した後・打ち切った後・再起動で止めきれなかった local の実行で、止まるまで同じチャンネルの動いている依頼に数える。
   壊す版のためのスイッチ（本体は全部 FALSE・"none"）:
     NoDedupe・NoOldIgnore・NoXCheck・NoCp・NoRecheck・PhaseAtAccept・RestartReset・
     IgnoreLeft（止まっていない実行を数えない）・RecordAtLaunch（承認した計画を起動の直前に記録する）・
     DeclineBad（"write" 断るのに課題に書く・"writeapv" 承認だけ断るのに課題に書く・"launch" 断るのに作業を頼む）・BindOnDecline（動いている依頼で断った最初の指示でも紐づける）・NoUnbind（最初の指示が課題に書く前に失敗しても紐づけを外さない）・
     NeedlessDecline（動いている依頼が無くても断る）・FailAfter（起動できず失敗した承認を作業の後に進める）・SkipAccept（受け付けた状態を飛ばして課題に書いた状態にする）・
     LaunchNoWrite（課題に書く前に起動する）・LaunchOnReadFail（起動の直前に課題を読めなくても起動する）。
     承認の起動の直前の読み直しの結果は rd（"-" 読んでいない・"ok" 読めた・"chg" 読めて計画が変わっていた）に残す。 *)
EXTENDS Integers, FiniteSets, TLC
CONSTANTS Conf, EMAX, PCMAX, BVMAX, CEMAX, DMAX,
          NoDedupe, NoOldIgnore, NoXCheck, NoCp, NoRecheck, PhaseAtAccept, RestartReset,
          IgnoreLeft, RecordAtLaunch, DeclineBad, BindOnDecline, NoUnbind,
          NeedlessDecline, FailAfter, SkipAccept, LaunchNoWrite, LaunchOnReadFail

Spec == CASE Conf = "race" -> [m1 |-> <<"R1", "approve">>, m2 |-> <<"R2", "approve">>, m3 |-> <<"R1", "edit">>]
          [] Conf = "mix" -> [m1 |-> <<"R1", "approve">>, m2 |-> <<"B", "follow">>, m3 |-> <<"R3", "edit">>]
          [] Conf = "two" -> [m1 |-> <<"R1", "approve">>, m2 |-> <<"R1", "approve">>, m3 |-> <<"R1", "edit">>]
          [] Conf = "one" -> [m1 |-> <<"R1", "edit">>, m2 |-> <<"R1", "approve">>, m3 |-> <<"R1", "edit">>]
Msgs == DOMAIN Spec
ThreadOf(m) == Spec[m][1]
KindOf(m) == Spec[m][2]
Threads == {ThreadOf(m) : m \in Msgs}
Issues == {"I", "J"}
PIssues == {"I"}
ChanOf(t) == CASE t = "R1" -> "C1" [] t = "R2" -> "C2" [] t = "B" -> "C1" [] t = "R3" -> "C2"
LinkOf(t) == CASE t = "R1" -> "I" [] t = "R2" -> "I" [] t = "B" -> "J" [] t = "R3" -> "J"
Bound0 == [i \in Issues |-> IF (i = "J") /\ (Conf = "mix") THEN "B" ELSE "-"]
Chans == {ChanOf(t) : t \in Threads}

ACT == {"accepted", "wrote", "running"}
Rank(p) == IF p = "unbound" THEN 0 ELSE IF p = "before" THEN 1 ELSE 2
IRank(s) == CASE s = "none" -> 0 [] s = "accepted" -> 1 [] s = "wrote" -> 2 [] s = "running" -> 3 [] OTHER -> 4

VARIABLES epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd
vars == <<epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

PlanFull(i) == <<pc[i], ce[i], bv[i]>>
HiOf(ph) == IF \E t \in Threads : ph[t] = "after" THEN "work" ELSE IF \E t \in Threads : ph[t] = "before" THEN "bound" ELSE "none"
ActOn(c) == \E m \in Msgs : (inst[m] \in ACT) /\ (ChanOf(ThreadOf(m)) = c)
LeftOn(c) == \E m \in left : ChanOf(ThreadOf(m)) = c
Cp(c) == NeedlessDecline \/ ((~NoCp) /\ (ActOn(c) \/ ((~IgnoreLeft) /\ LeftOn(c))))

Init == /\ epoch = 0
        /\ posted = [m \in Msgs |-> -1]
        /\ dcount = [m \in Msgs |-> 0]
        /\ seen = {}
        /\ inst = [m \in Msgs |-> "none"]
        /\ ik = [m \in Msgs |-> "-"]
        /\ apv = [m \in Msgs |-> "-"]
        /\ accp = [m \in Msgs |-> "-"]
        /\ accd = {}
        /\ fst = {}
        /\ bound = Bound0
        /\ phase = [t \in Threads |-> "unbound"]
        /\ pc = [i \in Issues |-> 0]
        /\ bv = [i \in Issues |-> 0]
        /\ runs = {}
        /\ wrote = [m \in Msgs |-> 0]
        /\ launches = [m \in Msgs |-> 0]
        /\ dreply = [m \in Msgs |-> 0]
        /\ lw = [t \in Threads |-> FALSE]
        /\ hi = "none"
        /\ ce = [i \in Issues |-> 0]
        /\ stale = FALSE
        /\ left = {}
        /\ dleft = {}
        /\ rd = [m \in Msgs |-> "-"]

Post(m) == /\ posted[m] = -1
           /\ posted' = [posted EXCEPT ![m] = epoch]
           /\ UNCHANGED <<epoch, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

(* 断る。課題に書かず、作業を頼まない。bind = TRUE は壊した版（BindOnDecline）だけ。 *)
Decline(m, bind) ==
  LET t == ThreadOf(m)
      c == ChanOf(t)
      i == LinkOf(t)
      byLeft == (~ActOn(c)) /\ LeftOn(c)
  IN /\ inst' = [inst EXCEPT ![m] = "declined"]
     /\ ik' = [ik EXCEPT ![m] = IF (DeclineBad = "writeapv") /\ (KindOf(m) = "approve") THEN "approve" ELSE "-"]
     /\ dreply' = [dreply EXCEPT ![m] = @ + 1]
     /\ dleft' = IF byLeft THEN dleft \union {m} ELSE dleft
     /\ wrote' = [wrote EXCEPT ![m] = IF (DeclineBad = "write") \/ ((DeclineBad = "writeapv") /\ (KindOf(m) = "approve")) THEN @ + 1 ELSE @]
     /\ launches' = [launches EXCEPT ![m] = IF DeclineBad = "launch" THEN @ + 1 ELSE @]
     /\ bound' = IF bind THEN [bound EXCEPT ![i] = t] ELSE bound
     /\ UNCHANGED <<epoch, posted, apv, accp, accd, fst, phase, pc, bv, runs, lw, hi, ce, stale, left, rd>>

AcceptB(m) == /\ inst' = [inst EXCEPT ![m] = "accepted"]
              /\ ik' = [ik EXCEPT ![m] = "bfollow"]
              /\ accd' = accd \union {m}
              /\ UNCHANGED <<epoch, posted, apv, accp, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

AcceptR(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      cls == IF phase[t] = "after" THEN "follow" ELSE IF KindOf(m) = "approve" THEN "approve" ELSE "plan"
      ph1 == IF phase[t] = "after" THEN "after" ELSE IF (cls = "approve") /\ PhaseAtAccept THEN "after" ELSE "before"
      phase1 == [phase EXCEPT ![t] = ph1]
  IN /\ inst' = [inst EXCEPT ![m] = IF SkipAccept THEN "wrote" ELSE "accepted"]
     /\ wrote' = [wrote EXCEPT ![m] = IF SkipAccept THEN @ + 1 ELSE @]
     /\ ik' = [ik EXCEPT ![m] = cls]
     /\ apv' = [apv EXCEPT ![m] = IF cls = "approve" THEN PlanFull(i) ELSE "-"]
     /\ accp' = [accp EXCEPT ![m] = IF cls = "approve" THEN PlanFull(i) ELSE "-"]
     /\ accd' = accd \union {m}
     /\ fst' = IF phase[t] = "unbound" THEN fst \union {m} ELSE fst \ {m}
     /\ bound' = [bound EXCEPT ![i] = t]
     /\ phase' = phase1
     /\ hi' = HiOf(phase1)
     /\ UNCHANGED <<epoch, posted, pc, bv, runs, launches, dreply, lw, ce, stale, left, dleft, rd>>

Decide(m) ==
  LET t == ThreadOf(m)
      c == ChanOf(t)
      i == LinkOf(t)
  IN IF t = "B" THEN (IF Cp(c) THEN Decline(m, FALSE) ELSE AcceptB(m))
     ELSE IF (~NoXCheck) /\ (bound[i] \notin {"-", t}) THEN Decline(m, FALSE)
     ELSE IF Cp(c) THEN Decline(m, BindOnDecline /\ (bound[i] = "-"))
     ELSE AcceptR(m)

Deliver(m) ==
  /\ posted[m] >= 0
  /\ dcount[m] < DMAX
  /\ dcount' = [dcount EXCEPT ![m] = @ + 1]
  /\ IF (~NoOldIgnore) /\ (posted[m] < epoch)
       THEN UNCHANGED <<epoch, posted, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>
     ELSE IF (~NoDedupe) /\ (m \in seen)
       THEN UNCHANGED <<epoch, posted, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>
     ELSE /\ seen' = seen \union {m}
          /\ Decide(m)

WriteIssue(m) == /\ inst[m] = "accepted"
                 /\ inst' = [inst EXCEPT ![m] = "wrote"]
                 /\ wrote' = [wrote EXCEPT ![m] = @ + 1]
                 /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

(* 課題に書く前の失敗（課題にコメントを付けられない・承認を受け付けるときに課題を読めない）。最初の指示なら紐づけを外す（request.md の F8「紐づけ」）。 *)
FailWrite(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      un == (m \in fst) /\ (~NoUnbind)
      phase1 == [phase EXCEPT ![t] = "unbound"]
  IN /\ inst[m] = "accepted"
     /\ inst' = [inst EXCEPT ![m] = "failed"]
     /\ seen' = seen \ {m}
     /\ bound' = IF un THEN [bound EXCEPT ![i] = "-"] ELSE bound
     /\ phase' = IF un THEN phase1 ELSE phase
     /\ hi' = IF un THEN HiOf(phase1) ELSE hi
     /\ accd' = IF un THEN accd \ {m} ELSE accd
     /\ fst' = IF un THEN fst \ {m} ELSE fst
     /\ UNCHANGED <<epoch, posted, dcount, ik, apv, accp, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, left, dleft, rd>>

Rec(m, ph) == [t |-> ThreadOf(m), kind |-> ik[m], cur |-> PlanFull(LinkOf(ThreadOf(m))), approved |-> accp[m], phaseAt |-> ph, workBefore |-> lw[ThreadOf(m)]]

(* 承認では、起動の直前に課題を読む（読めれば rd が "ok"、読めて計画が変わっていれば "chg"）。読めなければ起動せず FailRead で失敗する。 *)
Launch(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      rec == IF RecordAtLaunch THEN PlanFull(i) ELSE apv[m]
      chg == (ik[m] = "approve") /\ (~NoRecheck) /\ (PlanFull(i) # rec)
  IN /\ ((inst[m] = "wrote") \/ (LaunchNoWrite /\ (inst[m] = "accepted")))
     /\ IF chg
          THEN /\ inst' = [inst EXCEPT ![m] = "declined"]
               /\ dreply' = [dreply EXCEPT ![m] = @ + 1]
               /\ rd' = [rd EXCEPT ![m] = "chg"]
               /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, lw, hi, ce, stale, left, dleft>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "running"]
               /\ launches' = [launches EXCEPT ![m] = @ + 1]
               /\ stale' = (stale \/ ((ik[m] = "approve") /\ (PlanFull(i) # accp[m])))
               /\ runs' = runs \union {Rec(m, phase[t])}
               /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
               /\ IF ik[m] = "approve"
                    THEN /\ phase' = [phase EXCEPT ![t] = "after"]
                         /\ lw' = [lw EXCEPT ![t] = TRUE]
                         /\ hi' = HiOf([phase EXCEPT ![t] = "after"])
                    ELSE UNCHANGED <<phase, lw, hi>>
               /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, wrote, dreply, ce, left, dleft>>

(* 承認の起動の直前に課題を読めない。起動しない（LaunchOnReadFail は壊した版: 読めなくても起動する）。 *)
FailRead(m) ==
  LET t == ThreadOf(m)
  IN /\ inst[m] = "wrote"
     /\ ik[m] = "approve"
     /\ IF LaunchOnReadFail
          THEN /\ inst' = [inst EXCEPT ![m] = "running"]
               /\ launches' = [launches EXCEPT ![m] = @ + 1]
               /\ runs' = runs \union {Rec(m, phase[t])}
               /\ phase' = [phase EXCEPT ![t] = "after"]
               /\ lw' = [lw EXCEPT ![t] = TRUE]
               /\ hi' = HiOf([phase EXCEPT ![t] = "after"])
               /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, wrote, dreply, ce, stale, left, dleft, rd>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "failed"]
               /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

(* 起動できない失敗（claude にログインしていない等）。承認では課題を読めた後なので rd は "ok"。作業の後には進まない（FailAfter は壊した版）。 *)
FailStart(m) ==
  LET t == ThreadOf(m)
      ph1 == [phase EXCEPT ![t] = "after"]
      aft == FailAfter /\ (ik[m] = "approve")
  IN /\ inst[m] = "wrote"
     /\ inst' = [inst EXCEPT ![m] = "failed"]
     /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
     /\ phase' = IF aft THEN ph1 ELSE phase
     /\ hi' = IF aft THEN HiOf(ph1) ELSE hi
     /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, left, dleft>>

PlanAdds(m, q) == (ik[m] = "plan") /\ (q = "plan") /\ (pc[LinkOf(ThreadOf(m))] < PCMAX)

(* 結果を返す。lg = TRUE はその実行が止まらずに残ること。 *)
Finish(m, q, lg) == /\ inst[m] = "running"
                    /\ inst' = [inst EXCEPT ![m] = "returned"]
                    /\ pc' = IF PlanAdds(m, q) THEN [pc EXCEPT ![LinkOf(ThreadOf(m))] = @ + 1] ELSE pc
                    /\ ce' = IF PlanAdds(m, q) THEN [ce EXCEPT ![LinkOf(ThreadOf(m))] = 0] ELSE ce
                    /\ left' = IF lg THEN left \union {m} ELSE left
                    /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, bv, runs, wrote, launches, dreply, lw, hi, stale, dleft, rd>>

(* 時間の上限で打ち切る。lg = TRUE は止められずに残ること。 *)
Cut(m, lg) == /\ inst[m] = "running"
              /\ inst' = [inst EXCEPT ![m] = "cut"]
              /\ left' = IF lg THEN left \union {m} ELSE left
              /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, dleft, rd>>

(* 残った実行が止まったと確かめられる *)
LeftStops(m) == /\ m \in left
                /\ left' = left \ {m}
                /\ UNCHANGED <<epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, dleft, rd>>

(* 再起動: 動いている指示は打ち切り。動いていた実行は止めるが、止められないものが残る。前から残った実行も止めるが、止められないものが残る。 *)
Restart == /\ epoch < EMAX
           /\ epoch' = epoch + 1
           /\ seen' = {}
           /\ inst' = [m \in Msgs |-> IF inst[m] \in ACT THEN "cut" ELSE inst[m]]
           /\ \E S \in SUBSET {m \in Msgs : inst[m] = "running"}, K \in SUBSET left : left' = K \union S
           /\ bound' = IF RestartReset = "bound" THEN Bound0 ELSE bound
           /\ phase' = IF RestartReset = "phase" THEN [t \in Threads |-> "unbound"] ELSE phase
           /\ hi' = HiOf(phase')
           /\ UNCHANGED <<posted, dcount, ik, apv, accp, accd, fst, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, dleft, rd>>

EditPlanComment(i) == /\ i \in PIssues
                      /\ pc[i] > 0
                      /\ ce[i] < CEMAX
                      /\ ce' = [ce EXCEPT ![i] = @ + 1]
                      /\ UNCHANGED <<epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, stale, left, dleft, rd>>

EditBody(i) == /\ i \in PIssues
               /\ bv[i] < BVMAX
               /\ bv' = [bv EXCEPT ![i] = @ + 1]
               /\ UNCHANGED <<epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd>>

Next == \/ \E m \in Msgs : Post(m) \/ Deliver(m) \/ WriteIssue(m) \/ FailWrite(m) \/ Launch(m) \/ FailRead(m) \/ FailStart(m) \/ LeftStops(m)
        \/ \E m \in Msgs, lg \in BOOLEAN : Cut(m, lg)
        \/ \E m \in Msgs, q \in {"plan", "question"}, lg \in BOOLEAN : Finish(m, q, lg)
        \/ Restart
        \/ \E i \in Issues : EditBody(i) \/ EditPlanComment(i)

Spec_ == Init /\ [][Next]_vars

(* 性質 *)
Touch(m) == m \in accd
OneThreadPerIssue == \A m1, m2 \in Msgs : (Touch(m1) /\ Touch(m2) /\ (LinkOf(ThreadOf(m1)) = LinkOf(ThreadOf(m2)))) => (ThreadOf(m1) = ThreadOf(m2))
OneActivePerChannel == \A c \in Chans : Cardinality({m \in Msgs : ((inst[m] \in ACT) \/ (m \in left)) /\ (ChanOf(ThreadOf(m)) = c)}) <= 1
NoStaleLaunch == \A r \in runs : (r.kind = "approve") => (r.cur = r.approved)
PhaseOrder == \A r \in runs : /\ (r.kind \in {"plan", "approve"}) => (r.phaseAt = "before")
                             /\ (r.kind = "follow") => r.workBefore
AtMostOnce == \A m \in Msgs : (wrote[m] <= 1) /\ (launches[m] <= 1) /\ (dreply[m] <= 1)
DeclineIsClean == \A m \in Msgs : (inst[m] = "declined") => ((launches[m] = 0) /\ ((wrote[m] = 0) \/ (rd[m] = "chg")))
LaunchAfterWrite == \A m \in Msgs : (launches[m] >= 1) => (wrote[m] >= 1)
LaunchNeedsRead == \A m \in Msgs : ((ik[m] = "approve") /\ (launches[m] >= 1)) => (rd[m] = "ok")
AfterNeedsLaunch == \A t \in Threads : (phase[t] = "after") => (\E m \in Msgs : (ThreadOf(m) = t) /\ (ik[m] = "approve") /\ (launches[m] >= 1))
BoundHasBasis == \A i \in Issues : (bound[i] \notin {"-", Bound0[i]}) =>
                   (\E m \in accd : (ThreadOf(m) = bound[i]) /\ ~((inst[m] = "failed") /\ (wrote[m] = 0)))
UnbindStep(t) == \E m \in Msgs : (ThreadOf(m) = t) /\ (m \in fst) /\ (inst[m] = "accepted") /\ (inst'[m] = "failed") /\ (wrote[m] = 0)
PhaseMonotone == [][\A t \in Threads : (Rank(phase'[t]) >= Rank(phase[t])) \/ ((phase[t] = "before") /\ (phase'[t] = "unbound") /\ UnbindStep(t))]_vars
BindingKept == [][\A i \in Issues : ((bound[i] # "-") /\ (bound'[i] # bound[i])) => ((bound'[i] = "-") /\ UnbindStep(bound[i]))]_vars
RealBusy(c) == ActOn(c) \/ LeftOn(c)
RefuseJustified == [][\A m \in Msgs : ((inst[m] # "declined") /\ (inst'[m] = "declined")) =>
                        (((inst[m] \in {"none", "failed"}) /\ (RealBusy(ChanOf(ThreadOf(m))) \/ (bound[LinkOf(ThreadOf(m))] \notin {"-", ThreadOf(m)})))
                         \/ ((inst[m] = "wrote") /\ (ik[m] = "approve") /\ (PlanFull(LinkOf(ThreadOf(m))) # apv[m])))]_vars
InstEdges == {<<"none", "accepted">>, <<"none", "declined">>, <<"accepted", "wrote">>, <<"accepted", "failed">>, <<"accepted", "cut">>,
              <<"wrote", "running">>, <<"wrote", "failed">>, <<"wrote", "cut">>, <<"wrote", "declined">>,
              <<"running", "returned">>, <<"running", "cut">>, <<"failed", "accepted">>, <<"failed", "declined">>}
InstForward == [][\A m \in Msgs : (inst'[m] # inst[m]) =>
                     ((<<inst[m], inst'[m]>> \in InstEdges)
                      /\ (((inst[m] = "wrote") /\ (inst'[m] = "declined")) => (ik[m] = "approve"))
                      /\ ((inst[m] = "failed") => (wrote[m] = 0)))]_vars

(* 到達の確かめ用 *)
NoWorkReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "approve"))
NoFollowReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "follow"))
NoStaleDecline == ~(\E m \in Msgs : (ik[m] = "approve") /\ (inst[m] = "declined") /\ (m \in accd) /\ (wrote[m] = 1))
NoLeftDeclined == dleft = {}
NoRetryApprove == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (inst[m1] = "failed") /\ (wrote[m1] = 1) /\ (ik[m1] = "approve") /\ (rd[m1] = "ok") /\ (ik[m2] = "approve") /\ (inst[m2] = "accepted") /\ (phase[ThreadOf(m1)] = "before"))
NoReadFail == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 1) /\ (ik[m] = "approve") /\ (rd[m] = "-"))
NoUnbound == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 0) /\ (ik[m] # "-") /\ (m \notin accd))
====
