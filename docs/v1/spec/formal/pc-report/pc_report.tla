---- MODULE pc_report ----
(* F8 報告スレッドの指示を受け付ける（PC の形・local のチャンネル）の状態の遷移。Q-S-083 で課題のコメントの経路（Issue #221）を外した後の形。
   報告スレッドの紐づけ（紐づいていない → 作業の前 → 作業の後。最初の指示が課題に書く前に失敗したら紐づけを外す）、
   1 件の課題に 1 本のスレッド、承認した計画の記録と起動の直前の読み直し、同じチャンネルの動いている依頼（止まっていない実行を含む）との排他、
   断るときは課題に書かず作業を頼まない、同じ発言の再送、bot の再起動（止めていたあいだの Slack の返信は拾わない）、
   メンションの無い返信（順 1〜8 は何も書かない）を、性質の水準で形式化する。
   構成は Conf で選ぶ（発言は <<スレッド, 種類, メンション>>。最大 4 件）。
     "race": R1（C1）と R2（C2）が同じ課題 I をリンクする。最初の指示が競う。
     "mix" : R1（C1・課題 I）と、bot が立てた課題 J のスレッド B（C1）と、課題 J をリンクする R3（C2）。
     "bsil": R1 承認・B と R3 のメンションの無い返信。 "one": R1 だけ（メンションの無い最初の指示・承認・修正）。 "two": R1 だけ（承認・メンションの無い承認・修正）。
     "silu": sila と同じ返信を RM・RC が未紐づけで、"silv": silb と同じ返信を RM・RC が未紐づけで。
     "sila": メンションの無い返信（指示文が空の R1・リポジトリが変わった RM・cloud のチャンネルの RC・依頼のスレッド P）。 "silb": 同じ返信にメンションが付く。
   スレッド: R1 R2 R3 は報告スレッド、B は bot が依頼から立てた課題のスレッド、RM は紐づけた課題のリポジトリが今の設定と違う、RC はチャンネルの実行の方法が cloud になった（RM・RC は sila・silb では初めから紐づいていて、silu・silv では紐づいていない）、
   P は親投稿が bot へのメンションの依頼のスレッド（依頼文に課題のリンクがあっても報告スレッドにしない。Q-S-076）。
   入力の発言は、許可リストの人が人として書いた Slack の返信だけである（bot の発言・書き換え・消した知らせはモデルに入れない。何もしないので状態を動かさない）。
   壊す版のスイッチ（本体は全部 FALSE・"none"）は .cfg の定数で、pcr_c_*.tla の説明に書く。 *)
(* Q-S-089: 承認の言葉だけの発言は、作業の前でも後でも承認（今の計画を最初から頼む）。作業の後は、承認で bot が Claude Code を起動しようとした時（起動の直前の読み直しを通り、起動する処理を始める時）に進む。
   起動できたか・止まり方・結果のコメントの有無では作業の前に戻さない。起動する処理を始める前に終わる承認（読めず失敗・計画が変わって断った・起動する前に打ち切り）は作業の前のまま。
   壊した版の一部は EndMut（pcr_c_*.tla の Mut）で選ぶ: errback・cutback・cmback（終わり方で作業の前に戻す）・failnoadv（起動できなかった承認を作業の前のままにする）・cutearly・apvfollow・editplan・beforefollow。
   定数 FailAfter・ApproveAgain は Q-S-089 より前の名残で使わない（.cfg では FALSE のまま）。 *)
EXTENDS Integers, FiniteSets, TLC
CONSTANTS Conf, EMAX, PCMAX, BVMAX, CEMAX, DMAX,
          NoDedupe, NoOldIgnore, NoXCheck, NoCp, NoRecheck, PhaseAtAccept, RestartReset,
          IgnoreLeft, RecordAtLaunch, DeclineBad, BindOnDecline, NoUnbind,
          NeedlessDecline, FailAfter, SkipAccept, LaunchNoWrite, LaunchOnReadFail,
          ReplyNoMention, BNoMention, NoAfter, ApproveAgain, ReqAsReport, QuietBreak, ReplyDirty,
          ReplyBind, LeftReason, FinishedBusy
EndMut == "none"

Spec == CASE Conf = "race" -> [m1 |-> <<"R1", "approve", TRUE>>, m2 |-> <<"R2", "approve", FALSE>>, m3 |-> <<"R1", "edit", TRUE>>]
          [] Conf = "mix" -> [m1 |-> <<"R1", "approve", TRUE>>, m2 |-> <<"B", "follow", TRUE>>, m3 |-> <<"R3", "edit", TRUE>>]
          [] Conf = "bsil" -> [m1 |-> <<"R1", "approve", TRUE>>, m2 |-> <<"B", "follow", FALSE>>, m3 |-> <<"R3", "edit", FALSE>>]
          [] Conf = "two" -> [m1 |-> <<"R1", "approve", TRUE>>, m2 |-> <<"R1", "approve", FALSE>>, m3 |-> <<"R1", "edit", TRUE>>]
          [] Conf = "one" -> [m1 |-> <<"R1", "edit", FALSE>>, m2 |-> <<"R1", "approve", TRUE>>, m3 |-> <<"R1", "edit", TRUE>>]
          [] Conf = "sila" -> [m1 |-> <<"R1", "empty", FALSE>>, m2 |-> <<"RM", "edit", FALSE>>, m3 |-> <<"RC", "edit", FALSE>>, m4 |-> <<"P", "edit", FALSE>>]
          [] Conf = "silb" -> [m1 |-> <<"R1", "empty", TRUE>>, m2 |-> <<"RM", "edit", TRUE>>, m3 |-> <<"RC", "edit", TRUE>>, m4 |-> <<"P", "edit", TRUE>>]
          [] Conf = "silu" -> [m1 |-> <<"R1", "empty", FALSE>>, m2 |-> <<"RM", "edit", FALSE>>, m3 |-> <<"RC", "edit", FALSE>>, m4 |-> <<"P", "edit", FALSE>>]
          [] Conf = "silv" -> [m1 |-> <<"R1", "empty", TRUE>>, m2 |-> <<"RM", "edit", TRUE>>, m3 |-> <<"RC", "edit", TRUE>>, m4 |-> <<"P", "edit", TRUE>>]
Msgs == DOMAIN Spec
ThreadOf(m) == Spec[m][1]
KindOf(m) == Spec[m][2]
MenOf(m) == Spec[m][3]
Threads == {ThreadOf(m) : m \in Msgs}
Issues == {"I", "J", "K", "L", "M"}
PIssues == {"I"}
ChanOf(t) == CASE t = "R1" -> "C1" [] t = "R2" -> "C2" [] t = "B" -> "C1" [] t = "R3" -> "C2" [] t = "RM" -> "C1" [] t = "RC" -> "C3" [] t = "P" -> "C1"
LinkOf(t) == CASE t = "R1" -> "I" [] t = "R2" -> "I" [] t = "B" -> "J" [] t = "R3" -> "J" [] t = "RM" -> "K" [] t = "RC" -> "L" [] t = "P" -> "M"
RepoBad(t) == t = "RM"
CloudChan(c) == c = "C3"
ReqThr(t) == t = "P"
PreBound == Conf \in {"sila", "silb"}
Bound0 == [i \in Issues |-> IF (i = "J") /\ (Conf \in {"mix", "bsil"}) THEN "B"
                            ELSE IF (i = "K") /\ ("RM" \in Threads) /\ PreBound THEN "RM"
                            ELSE IF (i = "L") /\ ("RC" \in Threads) /\ PreBound THEN "RC" ELSE "-"]
Phase0 == [t \in Threads |-> IF (t \in {"RM", "RC"}) /\ PreBound THEN "before" ELSE "unbound"]
Chans == {ChanOf(t) : t \in Threads}

ACT == {"accepted", "wrote", "running"}
Rank(p) == IF p = "unbound" THEN 0 ELSE IF p = "before" THEN 1 ELSE 2

VARIABLES endk, epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy
vars == <<endk, epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

PlanFull(i) == <<pc[i], ce[i], bv[i]>>
HiOf(ph) == IF \E t \in Threads : ph[t] = "after" THEN "work" ELSE IF \E t \in Threads : ph[t] = "before" THEN "bound" ELSE "none"
ActOn(c) == \E m \in Msgs : (inst[m] \in ACT) /\ (ChanOf(ThreadOf(m)) = c)
LeftOn(c) == \E m \in left : ChanOf(ThreadOf(m)) = c
FinOn(c) == \E m \in Msgs : (inst[m] \in {"returned", "cut"}) /\ (ChanOf(ThreadOf(m)) = c)
Cp(c) == NeedlessDecline \/ ((~NoCp) /\ (ActOn(c) \/ ((~IgnoreLeft) /\ LeftOn(c)) \/ (FinishedBusy /\ FinOn(c))))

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
        /\ phase = Phase0
        /\ pc = [i \in Issues |-> 0]
        /\ bv = [i \in Issues |-> 0]
        /\ runs = {}
        /\ wrote = [m \in Msgs |-> 0]
        /\ launches = [m \in Msgs |-> 0]
        /\ dreply = [m \in Msgs |-> 0]
        /\ lw = [t \in Threads |-> FALSE]
        /\ hi = HiOf(Phase0)
        /\ ce = [i \in Issues |-> 0]
        /\ stale = FALSE
        /\ left = {}
        /\ dleft = {}
        /\ rd = [m \in Msgs |-> "-"]
        /\ dwhy = [m \in Msgs |-> "-"]
        /\ endk = [m \in Msgs |-> "-"]

(* 利用者が Slack の返信を書く。epoch はその時の bot の起動の回。 *)
Post(m) == /\ posted[m] = -1
           /\ posted' = [posted EXCEPT ![m] = epoch]
           /\ UNCHANGED <<endk, epoch, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

(* 断る。課題に書かず、作業を頼まない。bind = TRUE は壊した版（BindOnDecline）だけ。 *)
Decline(m, bind, why) ==
  LET t == ThreadOf(m)
      c == ChanOf(t)
      i == LinkOf(t)
      byLeft == IF LeftReason = "never" THEN FALSE ELSE IF LeftReason = "always" THEN TRUE ELSE (~ActOn(c)) /\ LeftOn(c)
  IN /\ inst' = [inst EXCEPT ![m] = "declined"]
     /\ ik' = [ik EXCEPT ![m] = IF (DeclineBad = "writeapv") /\ (KindOf(m) = "approve") THEN "approve" ELSE "-"]
     /\ dreply' = [dreply EXCEPT ![m] = @ + 1]
     /\ dleft' = IF byLeft THEN dleft \union {m} ELSE dleft
     /\ wrote' = [wrote EXCEPT ![m] = IF (DeclineBad = "write") \/ ((DeclineBad = "writeapv") /\ (KindOf(m) = "approve")) THEN @ + 1 ELSE @]
     /\ launches' = [launches EXCEPT ![m] = IF DeclineBad = "launch" THEN @ + 1 ELSE @]
     /\ bound' = IF bind THEN [bound EXCEPT ![i] = t] ELSE bound
     /\ dwhy' = [dwhy EXCEPT ![m] = why]
     /\ UNCHANGED <<endk, epoch, posted, apv, accp, accd, fst, phase, pc, bv, runs, lw, hi, ce, stale, left, rd>>

AcceptB(m) == /\ inst' = [inst EXCEPT ![m] = "accepted"]
              /\ ik' = [ik EXCEPT ![m] = "bfollow"]
              /\ accd' = accd \union {m}
              /\ UNCHANGED <<endk, epoch, posted, apv, accp, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

AcceptR(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      first == phase[t] = "unbound"
      cls == IF ((phase[t] = "after") /\ (EndMut # "editplan") /\ ((KindOf(m) # "approve") \/ (EndMut = "apvfollow"))) \/ ((EndMut = "beforefollow") /\ (KindOf(m) # "approve")) THEN "follow" ELSE IF KindOf(m) = "approve" THEN "approve" ELSE "plan"
      ph1 == IF phase[t] = "after" THEN "after" ELSE IF (cls = "approve") /\ PhaseAtAccept THEN "after" ELSE "before"
      phase1 == [phase EXCEPT ![t] = ph1]
  IN /\ inst' = [inst EXCEPT ![m] = IF SkipAccept THEN "wrote" ELSE "accepted"]
     /\ wrote' = [wrote EXCEPT ![m] = IF SkipAccept THEN @ + 1 ELSE @]
     /\ ik' = [ik EXCEPT ![m] = cls]
     /\ apv' = [apv EXCEPT ![m] = IF cls = "approve" THEN PlanFull(i) ELSE "-"]
     /\ accp' = [accp EXCEPT ![m] = IF cls = "approve" THEN PlanFull(i) ELSE "-"]
     /\ accd' = accd \union {m}
     /\ fst' = IF first THEN fst \union {m} ELSE fst \ {m}
     /\ bound' = [bound EXCEPT ![i] = t]
     /\ phase' = phase1
     /\ hi' = HiOf(phase1)
     /\ UNCHANGED <<endk, epoch, posted, pc, bv, runs, launches, dreply, lw, ce, stale, left, dleft, rd, dwhy>>

(* 順 1〜8 に当たるメンションの無い返信（別のスレッドで扱っている・bot が立てた課題のスレッド・依頼のスレッド・リポジトリ違い・cloud・指示文が空）: 何も書かず何もしない。 *)
Silent(m) == UNCHANGED <<endk, epoch, posted, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

(* メンションの付いた返信への返信だけの扱い（課題の無いスレッド・報告スレッドを受けないチャンネル・依頼文が空）。依頼の状態を作らず、課題に書かず、紐づけない。 *)
Reply(m, why) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      bind == ((ReplyBind = "cloud") /\ (why = "cloud")) \/ ((ReplyBind = "repo") /\ RepoBad(t))
  IN /\ dreply' = [dreply EXCEPT ![m] = @ + 1]
     /\ dwhy' = [dwhy EXCEPT ![m] = why]
     /\ wrote' = [wrote EXCEPT ![m] = IF ReplyDirty THEN @ + 1 ELSE @]
     /\ bound' = IF bind THEN [bound EXCEPT ![i] = t] ELSE bound
     /\ UNCHANGED <<endk, epoch, posted, inst, ik, apv, accp, accd, fst, phase, pc, bv, runs, launches, lw, hi, ce, stale, left, dleft, rd>>

Decide(m) ==
  LET t == ThreadOf(m)
      c == ChanOf(t)
      i == LinkOf(t)
      ml == ~MenOf(m)
      reqKnown == ReqThr(t) /\ ~(ReqAsReport /\ (epoch > 0))
  IN IF t = "B"
       THEN (IF ml /\ (~BNoMention) THEN Silent(m) ELSE IF Cp(c) THEN Decline(m, FALSE, "busy") ELSE AcceptB(m))
     ELSE IF reqKnown
       THEN (IF ml THEN Silent(m) ELSE Reply(m, "nothread"))
     ELSE IF RepoBad(t)
       THEN (IF ml /\ (QuietBreak # "repo") THEN Silent(m) ELSE Reply(m, "nothread"))
     ELSE IF CloudChan(c)
       THEN (IF ml /\ (QuietBreak # "cloud") THEN Silent(m) ELSE Reply(m, "cloud"))
     ELSE IF (~NoXCheck) /\ (bound[i] \notin {"-", t})
       THEN (IF MenOf(m) \/ ReplyNoMention THEN Decline(m, FALSE, "xthread") ELSE Silent(m))
     ELSE IF KindOf(m) = "empty"
       THEN (IF ml /\ (QuietBreak # "empty") THEN Silent(m) ELSE Reply(m, "empty"))
     ELSE IF Cp(c) THEN Decline(m, BindOnDecline /\ (bound[i] = "-"), "busy")
     ELSE AcceptR(m)

Deliver(m) ==
  /\ posted[m] >= 0
  /\ dcount[m] < DMAX
  /\ dcount' = [dcount EXCEPT ![m] = @ + 1]
  /\ IF (~NoOldIgnore) /\ (posted[m] < epoch)
       THEN UNCHANGED <<endk, epoch, posted, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>
     ELSE IF (~NoDedupe) /\ (m \in seen)
       THEN UNCHANGED <<endk, epoch, posted, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>
     ELSE /\ seen' = seen \union {m}
          /\ Decide(m)

WriteIssue(m) == /\ inst[m] = "accepted"
                 /\ inst' = [inst EXCEPT ![m] = "wrote"]
                 /\ wrote' = [wrote EXCEPT ![m] = @ + 1]
                 /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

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
     /\ hi' = HiOf(phase')
     /\ accd' = IF un THEN accd \ {m} ELSE accd
     /\ fst' = IF un THEN fst \ {m} ELSE fst
     /\ UNCHANGED <<endk, epoch, posted, dcount, ik, apv, accp, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, left, dleft, rd, dwhy>>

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
               /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, lw, hi, ce, stale, left, dleft, dwhy>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "running"]
               /\ launches' = [launches EXCEPT ![m] = @ + 1]
               /\ stale' = (stale \/ ((ik[m] = "approve") /\ (PlanFull(i) # accp[m])))
               /\ runs' = runs \union {Rec(m, phase[t])}
               /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
               /\ phase' = IF (ik[m] = "approve") /\ (~NoAfter) THEN [phase EXCEPT ![t] = "after"] ELSE phase
               /\ hi' = HiOf(phase')
               /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, wrote, dreply, lw, ce, left, dleft, dwhy>>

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
               /\ hi' = HiOf(phase')
               /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, wrote, dreply, ce, stale, left, dleft, rd, dwhy>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "failed"]
               /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

(* 起動できない失敗（claude にログインしていない等）。承認では起動の直前の読み直しを通った後なので rd は "ok" で、作業の後に進む（Q-S-089。failnoadv は壊した版: 起動できなかった承認を作業の前のままにする）。 *)
FailStart(m) ==
  LET t == ThreadOf(m)
      aft == (ik[m] = "approve") /\ (~NoAfter) /\ (EndMut # "failnoadv")
  IN /\ inst[m] = "wrote"
     /\ inst' = [inst EXCEPT ![m] = "failed"]
     /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
     /\ phase' = IF aft THEN [phase EXCEPT ![t] = "after"] ELSE phase
     /\ hi' = HiOf(phase')
     /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, left, dleft, dwhy>>

PlanAdds(m, q) == (ik[m] = "plan") /\ (q = "plan") /\ (pc[LinkOf(ThreadOf(m))] < PCMAX)

(* 承認の作業が終わるとき。作業の後は起動を始めた時にもう進んでいるので、終わり方 e では動かさない（request.md:771-773・:850）。終わり方 e は観測した事実:
   "normal" 正常に終わり結果を返した・"nocm" 正常に終わったが結果のコメントが付かなかった・"errcm" エラーで終わったがその前に結果のコメントが付いた・"stop" bot が終わる前に止めた・"err" エラーで終わり結果のコメントも無い。
   EndMut の errback（err で作業の前に戻す）・cutback（stop で戻す。Restart も）・cmback（nocm・errcm で戻す）は、終わり方で作業の前に戻す壊した版。 *)
PhaseEnd(m, e) == IF (ik[m] = "approve") /\ (((EndMut = "errback") /\ (e = "err")) \/ ((EndMut = "cutback") /\ (e = "stop")) \/ ((EndMut = "cmback") /\ (e \in {"nocm", "errcm"}))) THEN [phase EXCEPT ![ThreadOf(m)] = "before"] ELSE phase
LwEnd(m, e) == IF (ik[m] = "approve") /\ (e # "err") THEN [lw EXCEPT ![ThreadOf(m)] = TRUE] ELSE lw

(* 起動した実行が結果を返さずにエラーなどで終わり、依頼は失敗した。承認以外の依頼は "err" だけ（作業の前後に関わらない）。 *)
FailRun(m, e) == /\ inst[m] = "running"
                 /\ ((ik[m] = "approve") \/ (e = "err"))
                 /\ inst' = [inst EXCEPT ![m] = "failed"]
                 /\ endk' = [endk EXCEPT ![m] = e]
                 /\ phase' = PhaseEnd(m, e)
                 /\ lw' = LwEnd(m, e)
                 /\ hi' = HiOf(phase')
                 /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, runs, wrote, launches, dreply, ce, stale, left, dleft, rd, dwhy>>

(* 結果を返す。lg = TRUE はその実行が止まらずに残ること。承認が正常に終わって結果を返したら作業の後になる。 *)
Finish(m, q, lg) == /\ inst[m] = "running"
                    /\ inst' = [inst EXCEPT ![m] = "returned"]
                    /\ endk' = [endk EXCEPT ![m] = "normal"]
                    /\ phase' = PhaseEnd(m, "normal")
                    /\ lw' = LwEnd(m, "normal")
                    /\ hi' = HiOf(phase')
                    /\ pc' = IF PlanAdds(m, q) THEN [pc EXCEPT ![LinkOf(ThreadOf(m))] = @ + 1] ELSE pc
                    /\ ce' = IF PlanAdds(m, q) THEN [ce EXCEPT ![LinkOf(ThreadOf(m))] = 0] ELSE ce
                    /\ left' = IF lg THEN left \union {m} ELSE left
                    /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, bv, runs, wrote, launches, dreply, stale, dleft, rd, dwhy>>

(* 時間の上限で打ち切る。lg = TRUE は止められずに残ること。承認の実行は起動を始めた時にもう作業の後なので、終わり方では動かさない（cutback は壊した版）。 *)
Cut(m, lg) == /\ inst[m] = "running"
              /\ inst' = [inst EXCEPT ![m] = "cut"]
              /\ endk' = [endk EXCEPT ![m] = "stop"]
              /\ phase' = PhaseEnd(m, "stop")
              /\ lw' = LwEnd(m, "stop")
              /\ hi' = HiOf(phase')
              /\ left' = IF lg THEN left \union {m} ELSE left
              /\ UNCHANGED <<epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, pc, bv, runs, wrote, launches, dreply, ce, stale, dleft, rd, dwhy>>

(* 残った実行が止まったと確かめられる *)
LeftStops(m) == /\ m \in left
                /\ left' = left \ {m}
                /\ UNCHANGED <<endk, epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, dleft, rd, dwhy>>

(* 再起動: 動いている指示は打ち切り。動いていた実行は止めるが、止められないものが残る。前から残った実行も止めるが、止められないものが残る。
   動いていた承認の実行は、起動を始めた時にもう作業の後に進んでいる。起動を始めていない承認（受け付けた・課題に書いた）は作業の前のまま（Q-D-108・Q-S-089。cutearly は壊した版）。
   最初の指示が課題に書く途中で打ち切られても紐づけは残る（Q-D-108）。
   発言の重複の記憶は失うが、再起動より前の返信は posted < epoch で拾わない。紐づけ・作業の前後は保つ（RestartReset はそれぞれを失う壊した版。EndMut の cutunbind・cutback も壊した版）。 *)
SRunning == "running"
KApprove == "approve"
EStop == "stop"
CutEarly == EndMut = "cutearly"
NotRun(m) == (inst[m] = "accepted") \/ (inst[m] = "wrote")
Restart ==
  LET run == {m \in Msgs : inst[m] = SRunning}
      early == {m \in Msgs : NotRun(m) /\ (ik[m] = KApprove)}
      unb == {i \in Issues : \E m \in fst : NotRun(m) /\ (LinkOf(ThreadOf(m)) = i)}
      aft == {ThreadOf(m) : m \in (IF CutEarly THEN early ELSE {})}
      wk == {ThreadOf(m) : m \in {x \in run : ik[x] = KApprove}}
      bk == IF EndMut = "cutback" THEN wk ELSE {}
  IN /\ epoch < EMAX
     /\ epoch' = epoch + 1
     /\ seen' = {}
     /\ inst' = [m \in Msgs |-> IF inst[m] \in ACT THEN "cut" ELSE inst[m]]
     /\ endk' = [m \in Msgs |-> IF m \in run THEN EStop ELSE endk[m]]
     /\ \E S \in SUBSET run, K \in SUBSET left : left' = K \union S
     /\ bound' = IF RestartReset = "bound" THEN Bound0 ELSE [i \in Issues |-> IF (EndMut = "cutunbind") /\ (i \in unb) THEN "-" ELSE bound[i]]
     /\ phase' = IF RestartReset = "phase" THEN Phase0 ELSE [t \in Threads |-> IF t \in aft THEN "after" ELSE IF t \in bk THEN "before" ELSE phase[t]]
     /\ lw' = [t \in Threads |-> IF t \in wk THEN TRUE ELSE lw[t]]
     /\ hi' = HiOf(phase')
     /\ UNCHANGED <<posted, dcount, ik, apv, accp, accd, fst, pc, bv, runs, wrote, launches, dreply, ce, stale, dleft, rd, dwhy>>

EditPlanComment(i) == /\ i \in PIssues
                      /\ pc[i] > 0
                      /\ ce[i] < CEMAX
                      /\ ce' = [ce EXCEPT ![i] = @ + 1]
                      /\ UNCHANGED <<endk, epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, stale, left, dleft, rd, dwhy>>

EditBody(i) == /\ i \in PIssues
               /\ bv[i] < BVMAX
               /\ bv' = [bv EXCEPT ![i] = @ + 1]
               /\ UNCHANGED <<endk, epoch, posted, dcount, seen, inst, ik, apv, accp, accd, fst, bound, phase, pc, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>

Next == \/ \E m \in Msgs : Post(m) \/ Deliver(m) \/ WriteIssue(m) \/ FailWrite(m) \/ Launch(m) \/ FailRead(m) \/ FailStart(m) \/ LeftStops(m)
        \/ \E m \in Msgs, lg \in BOOLEAN : Cut(m, lg)
        \/ \E m \in Msgs, q \in {"plan", "question"}, lg \in BOOLEAN : Finish(m, q, lg)
        \/ \E m \in Msgs : FailRun(m, "nocm") \/ FailRun(m, "errcm") \/ FailRun(m, "err")
        \/ Restart
        \/ \E i \in Issues : EditBody(i) \/ EditPlanComment(i)

Spec_ == Init /\ [][Next]_vars

(* 性質 *)
Touch(m) == m \in accd
OneThreadPerIssue == \A m1, m2 \in Msgs : (Touch(m1) /\ Touch(m2) /\ (LinkOf(ThreadOf(m1)) = LinkOf(ThreadOf(m2)))) => (ThreadOf(m1) = ThreadOf(m2))
OneActivePerChannel == \A c \in Chans : Cardinality({m \in Msgs : ((inst[m] \in ACT) \/ (m \in left)) /\ (ChanOf(ThreadOf(m)) = c)}) <= 1
NoStaleLaunch == \A r \in runs : (r.kind = "approve") => (r.cur = r.approved)
(* 受け付けた時点の検査（request.md:769・:776）。計画の修正として受け付けた発言は、受け付けた時点で作業の後でない（紐づけ前か作業の前）。続きの依頼として受け付けた発言は、受け付けた時点で作業の後。
   受け付けは、依頼の状態が none か failed から accepted（SkipAccept の壊した版は wrote）へ進む行為（AcceptR だけ）。受け付けた時点の作業の前後は phase（行為の前の値）で見る。起動の記録（runs）は見ない。 *)
PhaseOrder == [][\A m \in Msgs : ((inst[m] \in {"none", "failed"}) /\ (inst'[m] \in {"accepted", "wrote"})) => (((ik'[m] = "plan") => (phase[ThreadOf(m)] /= "after")) /\ ((ik'[m] = "follow") => (phase[ThreadOf(m)] = "after")))]_vars
AtMostOnce == \A m \in Msgs : (wrote[m] <= 1) /\ (launches[m] <= 1) /\ (dreply[m] <= 1)
DeclineIsClean == \A m \in Msgs : (inst[m] = "declined") => ((launches[m] = 0) /\ ((wrote[m] = 0) \/ (rd[m] = "chg")))
LaunchAfterWrite == \A m \in Msgs : (launches[m] >= 1) => (wrote[m] >= 1)
LaunchNeedsRead == \A m \in Msgs : ((ik[m] = "approve") /\ (launches[m] >= 1)) => (rd[m] = "ok")
(* 承認で起動しようとしたか（request.md:771-773・:850）。起動の直前の読み直しを通った承認は rd が "ok" になる（起動を始めた時と、起動できなかった失敗）。作業の後になるのはそのときだけで、起動しようとしたら必ず作業の後。 *)
Started(m) == (ik[m] = "approve") /\ (rd[m] = "ok")
AfterNeedsLaunch == \A t \in Threads : (phase[t] = "after") <=> (\E m \in Msgs : (ThreadOf(m) = t) /\ Started(m))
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
              <<"running", "returned">>, <<"running", "cut">>, <<"running", "failed">>, <<"failed", "accepted">>, <<"failed", "declined">>}
InstForward == [][\A m \in Msgs : (inst'[m] # inst[m]) =>
                     ((<<inst[m], inst'[m]>> \in InstEdges)
                      /\ (((inst[m] = "wrote") /\ (inst'[m] = "declined")) => (ik[m] = "approve"))
                      /\ ((inst[m] = "failed") => (wrote[m] = 0)))]_vars

(* 断る理由（request.md:48・:50・:758）。「busy」で断るのは、動いている依頼か止まっていない残った実行があるときだけで（残った実行が止まったと確かめられた後・依頼が終わりの状態に入った後は断らない）、
   理由が残った実行だけなら「前の実行が止まっていない」（dleft に入る）、動いている依頼があれば「断った」（dleft に入らない）。「xthread」で断るのは課題が別のスレッドに紐づいているときだけ。 *)
DeclineReason == [][\A m \in Msgs :
                      ((dwhy'[m] # dwhy[m]) /\ (dwhy'[m] \in {"busy", "xthread"})) =>
                        IF dwhy'[m] = "busy"
                          THEN RealBusy(ChanOf(ThreadOf(m))) /\ ((m \in dleft') <=> ((~ActOn(ChanOf(ThreadOf(m)))) /\ LeftOn(ChanOf(ThreadOf(m)))))
                          ELSE bound[LinkOf(ThreadOf(m))] \notin {"-", ThreadOf(m)}]_vars

(* 承認の言葉だけの発言は、作業の前でも後でも承認として受け付ける（request.md:769・:775・Q-S-089）。続きの依頼にしない。 *)
ApproveWordIsApproval == \A m \in accd : ((KindOf(m) = "approve") /\ (ThreadOf(m) # "B")) => (ik[m] = "approve")
(* 最初の指示が課題に書く途中・書いた後に bot が止まって打ち切りで終わっても、紐づけは残り、作業の前のまま（request.md:59・Q-D-108）。 *)
CutFirstKeepsBinding == \A m \in fst : (inst[m] = "cut") => ((bound[LinkOf(ThreadOf(m))] = ThreadOf(m)) /\ (phase[ThreadOf(m)] # "unbound"))

(* メンションの無い返信が順 1〜8 に当たる（bot が立てた課題のスレッド・依頼のスレッド・リポジトリ違い・cloud・別のスレッドに紐づいた課題・指示文が空）とき、
   最初に届いた処理は何も書かず・何も受け付けず・紐づけも作業の前後も動かさない。 *)
Sit(m) == LET t == ThreadOf(m) IN (t = "B") \/ ReqThr(t) \/ RepoBad(t) \/ CloudChan(ChanOf(t)) \/ (bound[LinkOf(t)] \notin {"-", t}) \/ (KindOf(m) = "empty")
NoMentionQuiet == [][\A m \in Msgs :
                      ((~MenOf(m)) /\ (dcount'[m] = dcount[m] + 1) /\ (m \notin seen) /\ Sit(m)) =>
                        ((inst'[m] = inst[m]) /\ (wrote'[m] = wrote[m]) /\ (launches'[m] = launches[m]) /\ (dreply'[m] = dreply[m])
                         /\ ((m \in accd') = (m \in accd)) /\ (bound' = bound) /\ (phase' = phase))]_vars
(* メンションの付いた返信でも、課題の無いスレッド・報告スレッドを受けないチャンネル・依頼文が空は、返信だけで依頼の状態を作らず・課題に書かず・紐づけない。 *)
ReplyOnlyClean == [][\A m \in Msgs :
                      ((dwhy'[m] \in {"nothread", "cloud", "empty"}) /\ (dwhy[m] # dwhy'[m])) =>
                        ((inst' = inst) /\ (wrote' = wrote) /\ (launches' = launches) /\ (accd' = accd) /\ (bound' = bound) /\ (phase' = phase))]_vars
(* 親投稿が bot へのメンションのスレッドは、依頼が断られた・失敗した・未作成でも、bot を起動し直しても、報告スレッドにしない。 *)
ReqThreadNeverReport == \A m \in Msgs : ReqThr(ThreadOf(m)) => ((m \notin accd) /\ (wrote[m] = 0) /\ (launches[m] = 0) /\ (bound[LinkOf(ThreadOf(m))] # ThreadOf(m)))
(* 止めていたあいだの Slack の返信は拾わない（起動した後に届いても何も受け付けない・返さない）。 *)
SlackOldIgnored == [][\A m \in Msgs :
                        ((posted[m] >= 0) /\ (posted[m] < epoch) /\ (dcount'[m] = dcount[m] + 1)) =>
                          ((inst'[m] = inst[m]) /\ (wrote'[m] = wrote[m]) /\ (launches'[m] = launches[m]) /\ (dreply'[m] = dreply[m]) /\ ((m \in accd') = (m \in accd)))]_vars

(* 到達の確かめ用 *)
NoWorkReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "approve"))
NoFollowReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "follow"))
NoStaleDecline == ~(\E m \in Msgs : (ik[m] = "approve") /\ (inst[m] = "declined") /\ (m \in accd) /\ (wrote[m] = 1))
NoLeftDeclined == dleft = {}
NoRetryApprove == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (inst[m1] = "failed") /\ (wrote[m1] = 1) /\ (ik[m1] = "approve") /\ (rd[m1] = "-") /\ (ik[m2] = "approve") /\ (inst[m2] = "accepted") /\ (phase[ThreadOf(m1)] = "before"))
NoReadFail == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 1) /\ (ik[m] = "approve") /\ (rd[m] = "-"))
NoUnbound == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 0) /\ (ik[m] # "-") /\ (m \notin accd))
NoMentionlessAccept == ~(\E m \in Msgs : (~MenOf(m)) /\ (m \in accd) /\ (ThreadOf(m) # "B"))
NoMentionlessBusy == ~(\E m \in Msgs : (~MenOf(m)) /\ (dwhy[m] = "busy"))
NoSilentXthread == ~(\E m \in Msgs : (~MenOf(m)) /\ (ThreadOf(m) = "R2") /\ (m \in seen) /\ (inst[m] = "none") /\ (bound["I"] = "R1"))
NoBSeen == ~(\E m \in Msgs : (ThreadOf(m) = "B") /\ (~MenOf(m)) /\ (m \in seen))
NoReplyNothread == ~(\E m \in Msgs : (dwhy[m] = "nothread") /\ (ThreadOf(m) = "RM"))
NoReplyCloud == ~(\E m \in Msgs : dwhy[m] = "cloud")
NoReplyCloudUnb == ~(\E m \in Msgs : (dwhy[m] = "cloud") /\ (ThreadOf(m) = "RC") /\ (bound["L"] = "-") /\ (phase["RC"] = "unbound"))
NoReplyRepoUnb == ~(\E m \in Msgs : (dwhy[m] = "nothread") /\ (ThreadOf(m) = "RM") /\ (bound["K"] = "-") /\ (phase["RM"] = "unbound"))
NoActiveDeclined == ~(\E m \in Msgs : (dwhy[m] = "busy") /\ (m \notin dleft))
NoAcceptAfterLeftStop == ~((dleft # {}) /\ (left = {}) /\ (\E m \in Msgs : (inst[m] \in ACT) /\ (m \notin dleft) /\ (ChanOf(ThreadOf(m)) \in {ChanOf(ThreadOf(d)) : d \in dleft})))
NoReplyEmpty == ~(\E m \in Msgs : dwhy[m] = "empty")
NoQuietEmpty == ~(\E m \in Msgs : (KindOf(m) = "empty") /\ (m \in seen) /\ (dreply[m] = 0))
NoReqAfterRestart == ~(\E m \in Msgs : ReqThr(ThreadOf(m)) /\ (dwhy[m] = "nothread") /\ (posted[m] >= 1))
NoReqQuiet == ~(\E m \in Msgs : ReqThr(ThreadOf(m)) /\ (m \in seen) /\ (dreply[m] = 0))
NoOldSlack == ~(\E m \in Msgs : (posted[m] >= 0) /\ (posted[m] < epoch) /\ (dcount[m] >= 1))
NoRunErr == ~(\E m \in Msgs : (ik[m] = "approve") /\ (endk[m] = "err") /\ (inst[m] = "failed") /\ (phase[ThreadOf(m)] = "after"))
NoRunRetry == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (ik[m1] = "approve") /\ (endk[m1] = "err") /\ (ik[m2] = "approve") /\ (launches[m2] >= 1))
NoCutAfter == ~(\E m \in Msgs : (ik[m] = "approve") /\ (endk[m] = "stop") /\ (phase[ThreadOf(m)] = "after"))
NoErrCmAfter == ~(\E m \in Msgs : (ik[m] = "approve") /\ (endk[m] = "errcm") /\ (inst[m] = "failed") /\ (phase[ThreadOf(m)] = "after"))
NoNoCmAfter == ~(\E m \in Msgs : (ik[m] = "approve") /\ (endk[m] = "nocm") /\ (inst[m] = "failed") /\ (phase[ThreadOf(m)] = "after"))
NoCutFollow == ~(\E m1, m2 \in Msgs : (ThreadOf(m1) = ThreadOf(m2)) /\ (ik[m1] = "approve") /\ (endk[m1] = "stop") /\ (ik[m2] = "follow") /\ (inst[m2] = "returned"))
NoReadCut == ~(\E m \in fst : (inst[m] = "cut") /\ (wrote[m] >= 1) /\ (bound[LinkOf(ThreadOf(m))] = ThreadOf(m)) /\ (phase[ThreadOf(m)] = "before"))
NoStartRetry == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (ik[m1] = "approve") /\ (inst[m1] = "failed") /\ (rd[m1] = "ok") /\ (ik[m2] = "approve") /\ (launches[m2] >= 1))
NoApproveTwice == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (ik[m1] = "approve") /\ (inst[m1] = "returned") /\ (ik[m2] = "approve") /\ (launches[m2] >= 1))
NoStartFailAfter == ~(\E m \in Msgs : (ik[m] = "approve") /\ (inst[m] = "failed") /\ (rd[m] = "ok") /\ (phase[ThreadOf(m)] = "after"))
====
