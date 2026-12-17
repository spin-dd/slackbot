---- MODULE pc_report ----
(* F8 報告スレッドの指示を受け付ける（PC の形・local のチャンネル）の状態の遷移。
   報告スレッドの紐づけ（紐づいていない → 作業の前 → 作業の後。最初の指示が課題に書く前に失敗したら紐づけを外す）、
   1 件の課題に 1 本のスレッド、承認した計画の記録と起動の直前の読み直し、同じチャンネルの動いている依頼（止まっていない実行を含む）との排他、
   断るときは課題に書かず作業を頼まない、同じ発言の再送、bot の再起動、課題のコメントの指示（紐づけた時刻から読む・読み直さない）、
   メンションの無い返信（順 1〜8 は何も書かない）、「作業をもう始めた」（作業を始めた時刻と同じか前に書かれた承認の言葉だけの指示）を、性質の水準で形式化する。
   構成は Conf で選ぶ（発言は <<スレッド, 種類, 出どころ, メンション>>。最大 4 件）。
     "race": R1（C1）と R2（C2）が同じ課題 I をリンクする。最初の指示が競う。
     "mix" : R1（C1・課題 I）と、bot が立てた課題 J のスレッド B（C1）と、課題 J をリンクする R3（C2）。
     "bsil": R1 承認・B と R3 のメンションの無い返信。 "one": R1 だけ（メンションの無い最初の指示・承認・修正）。 "two": R1 だけ（承認・メンションの無い承認・修正）。
     "cmta": R1 の Slack の承認と課題のコメントの承認・修正。 "cmtb": R1 のメンションの無い最初の指示と、課題のコメントの承認と、Slack の承認。
     "rb"  : R1 の最初の指示が失敗して紐づけが外れ、付け直される間に課題のコメントが付く（付け直した時刻から読む）。
     "cmtj": R1 の最初の指示・課題のコメント・bot が立てた課題 J のコメント・作業のリポジトリが変わった課題 K のコメント。 "cmtk": 同じ・実行の方法が cloud に変わった課題 L のコメント。
     "sila": メンションの無い返信（指示文が空の R1・リポジトリが変わった RM・cloud のチャンネルの RC・依頼のスレッド P）。 "silb": 同じ返信にメンションが付く。
   スレッド: R1 R2 R3 は報告スレッド、B は bot が依頼から立てた課題のスレッド、RM は紐づけた課題のリポジトリが今の設定と違う、RC はチャンネルの実行の方法が cloud になった（RM・RC は初めから紐づいている）、
   P は親投稿が bot へのメンションの依頼のスレッド（依頼文に課題のリンクがあっても報告スレッドにしない。Q-S-076）。
   時刻: T は秒（TMAX まで進む）。発言の書かれた時刻 pt・作業を始めた時刻 lt（承認で起動した時）・紐づけた時刻 bt・最初に紐づけた時刻 btf。同じ秒は「前」に倒す（pt <= lt は作業をもう始めた・課題のコメントは pt >= bt なら読む）。
   壊す版のスイッチ（本体は全部 FALSE・"none"）は .cfg の定数で、pcr_c_*.tla の説明に書く。 *)
EXTENDS Integers, FiniteSets, TLC
CONSTANTS Conf, EMAX, PCMAX, BVMAX, CEMAX, DMAX, TMAX,
          NoDedupe, NoOldIgnore, NoXCheck, NoCp, NoRecheck, PhaseAtAccept, RestartReset,
          IgnoreLeft, RecordAtLaunch, DeclineBad, BindOnDecline, NoUnbind,
          NeedlessDecline, FailAfter, SkipAccept, LaunchNoWrite, LaunchOnReadFail,
          NoStartCheck, ReplyNoMention, BNoMention, CmtAny, CmtReread, CmtOldIgnore, NoAfter,
          StrictEarly, StartedWrites, ApproveAgain, CmtNoTime, CmtFirstBind, CmtNoRepo, CmtRetryFailed, ReqAsReport, QuietBreak, ReplyDirty,
          NoBotId, NoMarkIgnore, StartedFirst, CmtOrderAny

Spec == CASE Conf = "race" -> [m1 |-> <<"R1", "approve", "S", TRUE>>, m2 |-> <<"R2", "approve", "S", FALSE>>, m3 |-> <<"R1", "edit", "S", TRUE>>]
          [] Conf = "mix" -> [m1 |-> <<"R1", "approve", "S", TRUE>>, m2 |-> <<"B", "follow", "S", TRUE>>, m3 |-> <<"R3", "edit", "S", TRUE>>]
          [] Conf = "bsil" -> [m1 |-> <<"R1", "approve", "S", TRUE>>, m2 |-> <<"B", "follow", "S", FALSE>>, m3 |-> <<"R3", "edit", "S", FALSE>>]
          [] Conf = "two" -> [m1 |-> <<"R1", "approve", "S", TRUE>>, m2 |-> <<"R1", "approve", "S", FALSE>>, m3 |-> <<"R1", "edit", "S", TRUE>>]
          [] Conf = "one" -> [m1 |-> <<"R1", "edit", "S", FALSE>>, m2 |-> <<"R1", "approve", "S", TRUE>>, m3 |-> <<"R1", "edit", "S", TRUE>>]
          [] Conf = "cmta" -> [m1 |-> <<"R1", "approve", "S", TRUE>>, m2 |-> <<"R1", "approve", "I", TRUE>>, m3 |-> <<"R1", "edit", "I", TRUE>>]
          [] Conf = "cmtb" -> [m1 |-> <<"R1", "edit", "S", FALSE>>, m2 |-> <<"R1", "approve", "I", TRUE>>, m3 |-> <<"R1", "approve", "S", TRUE>>]
          [] Conf = "rb" -> [m1 |-> <<"R1", "edit", "S", TRUE>>, m2 |-> <<"R1", "edit", "I", TRUE>>, m3 |-> <<"R1", "approve", "I", TRUE>>]
          [] Conf = "cmtj" -> [m1 |-> <<"R1", "edit", "S", TRUE>>, m2 |-> <<"R1", "edit", "I", TRUE>>, m3 |-> <<"R3", "edit", "I", TRUE>>, m4 |-> <<"RM", "edit", "I", TRUE>>]
          [] Conf = "cmtk" -> [m1 |-> <<"R1", "edit", "S", TRUE>>, m2 |-> <<"R1", "edit", "I", TRUE>>, m3 |-> <<"RC", "edit", "I", TRUE>>]
          [] Conf = "sila" -> [m1 |-> <<"R1", "empty", "S", FALSE>>, m2 |-> <<"RM", "edit", "S", FALSE>>, m3 |-> <<"RC", "edit", "S", FALSE>>, m4 |-> <<"P", "edit", "S", FALSE>>]
          [] Conf = "bot" -> [m1 |-> <<"R1", "edit", "S", TRUE>>, m2 |-> <<"R1", "edit", "K", TRUE>>, m3 |-> <<"R1", "edit", "M", TRUE>>, m4 |-> <<"R1", "approve", "S", TRUE>>]
          [] Conf = "silb" -> [m1 |-> <<"R1", "empty", "S", TRUE>>, m2 |-> <<"RM", "edit", "S", TRUE>>, m3 |-> <<"RC", "edit", "S", TRUE>>, m4 |-> <<"P", "edit", "S", TRUE>>]
Msgs == DOMAIN Spec
ThreadOf(m) == Spec[m][1]
KindOf(m) == Spec[m][2]
SrcOf(m) == Spec[m][3]
MenOf(m) == Spec[m][4]
Threads == {ThreadOf(m) : m \in Msgs}
Issues == {"I", "J", "K", "L", "M"}
PIssues == {"I"}
ChanOf(t) == CASE t = "R1" -> "C1" [] t = "R2" -> "C2" [] t = "B" -> "C1" [] t = "R3" -> "C2" [] t = "RM" -> "C1" [] t = "RC" -> "C3" [] t = "P" -> "C1"
LinkOf(t) == CASE t = "R1" -> "I" [] t = "R2" -> "I" [] t = "B" -> "J" [] t = "R3" -> "J" [] t = "RM" -> "K" [] t = "RC" -> "L" [] t = "P" -> "M"
RepoBad(t) == t = "RM"
CloudChan(c) == c = "C3"
ReqThr(t) == t = "P"
Bound0 == [i \in Issues |-> IF (i = "J") /\ (Conf \in {"mix", "bsil", "cmtj"}) THEN "B"
                            ELSE IF (i = "K") /\ ("RM" \in Threads) THEN "RM"
                            ELSE IF (i = "L") /\ ("RC" \in Threads) THEN "RC" ELSE "-"]
Phase0 == [t \in Threads |-> IF t \in {"RM", "RC"} THEN "before" ELSE "unbound"]
Chans == {ChanOf(t) : t \in Threads}

ACT == {"accepted", "wrote", "running"}
Rank(p) == IF p = "unbound" THEN 0 ELSE IF p = "before" THEN 1 ELSE 2

VARIABLES ltg, bid, epoch, posted, pt, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply
vars == <<ltg, bid, epoch, posted, pt, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply>>

PlanFull(i) == <<pc[i], ce[i], bv[i]>>
HiOf(ph) == IF \E t \in Threads : ph[t] = "after" THEN "work" ELSE IF \E t \in Threads : ph[t] = "before" THEN "bound" ELSE "none"
ActOn(c) == \E m \in Msgs : (inst[m] \in ACT) /\ (ChanOf(ThreadOf(m)) = c)
LeftOn(c) == \E m \in left : ChanOf(ThreadOf(m)) = c
Cp(c) == NeedlessDecline \/ ((~NoCp) /\ (ActOn(c) \/ ((~IgnoreLeft) /\ LeftOn(c))))

Init == /\ ltg = [t \in Threads |-> -1]
        /\ bid = {}
        /\ epoch = 0
        /\ posted = [m \in Msgs |-> -1]
        /\ pt = [m \in Msgs |-> -1]
        /\ T = 0
        /\ dcount = [m \in Msgs |-> 0]
        /\ seen = {}
        /\ inst = [m \in Msgs |-> "none"]
        /\ ik = [m \in Msgs |-> "-"]
        /\ apv = [m \in Msgs |-> "-"]
        /\ accp = [m \in Msgs |-> "-"]
        /\ accd = {}
        /\ fst = {}
        /\ bound = Bound0
        /\ bt = [i \in Issues |-> IF Bound0[i] # "-" THEN 0 ELSE -1]
        /\ btf = [i \in Issues |-> IF Bound0[i] # "-" THEN 0 ELSE -1]
        /\ phase = Phase0
        /\ pc = [i \in Issues |-> 0]
        /\ bv = [i \in Issues |-> 0]
        /\ runs = {}
        /\ wrote = [m \in Msgs |-> 0]
        /\ launches = [m \in Msgs |-> 0]
        /\ dreply = [m \in Msgs |-> 0]
        /\ lw = [t \in Threads |-> FALSE]
        /\ lt = [t \in Threads |-> -1]
        /\ hi = HiOf(Phase0)
        /\ ce = [i \in Issues |-> 0]
        /\ stale = FALSE
        /\ left = {}
        /\ dleft = {}
        /\ rd = [m \in Msgs |-> "-"]
        /\ dwhy = [m \in Msgs |-> "-"]
        /\ sreply = [m \in Msgs |-> 0]

(* 時が 1 秒進む *)
Tick == /\ T < TMAX
        /\ T' = T + 1
        /\ UNCHANGED <<bid, epoch, posted, pt, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* 利用者が書く（Slack の返信・課題のコメント）。課題のコメントは紐づけの有無に依らず付けられる。
   K は bot が課題に書いたコメント（bot が課題に書いた後に現れ、先頭が /slackbot で、作った人は許可リストの人と同じ。bot は書いた時にその ID を覚える。原子性: 書くことと ID を覚えることは 1 つの処理）、
   M は Claude Code が書いた結果のコメントの印を含むコメント（Claude Code を起動した後に現れ、先頭が /slackbot）。 *)
Post(m) == /\ posted[m] = -1
           /\ ((SrcOf(m) \notin {"K", "M"}) \/ (\E m2 \in Msgs : (m2 # m) /\ (LinkOf(ThreadOf(m2)) = LinkOf(ThreadOf(m))) /\ (IF SrcOf(m) = "K" THEN wrote[m2] >= 1 ELSE launches[m2] >= 1)))
           /\ posted' = [posted EXCEPT ![m] = epoch]
           /\ pt' = [pt EXCEPT ![m] = T]
           /\ bid' = IF SrcOf(m) = "K" THEN bid \union {m} ELSE bid
           /\ UNCHANGED <<epoch, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* 課題のコメントを読めるか。紐づけた課題のものだけ・今の紐づけを記録した秒と同じか後に作られたものだけ・作業のリポジトリが今の設定と同じで実行の方法が local のものだけ。 *)
CurBt(i) == IF CmtFirstBind THEN btf[i] ELSE bt[i]
ReadableC(m) == LET t == ThreadOf(m)
                    i == LinkOf(t)
                IN /\ bound[i] = t
                   /\ (CmtNoTime \/ (pt[m] >= CurBt(i)))
                   /\ (CmtNoRepo \/ ((~RepoBad(t)) /\ (~CloudChan(ChanOf(t)))))
ReadableTrue(m) == LET t == ThreadOf(m)
                       i == LinkOf(t)
                   IN (bound[i] = t) /\ (pt[m] >= bt[i]) /\ (~RepoBad(t)) /\ (~CloudChan(ChanOf(t)))
ReadableNow(m) == (SrcOf(m) = "S") \/ CmtAny \/ ReadableC(m)

(* 断る。課題に書かず、作業を頼まない。bind = TRUE は壊した版（BindOnDecline）だけ。 *)
Decline(m, bind, why) ==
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
     /\ bt' = IF bind THEN [bt EXCEPT ![i] = T] ELSE bt
     /\ btf' = IF bind /\ (btf[i] < 0) THEN [btf EXCEPT ![i] = T] ELSE btf
     /\ dwhy' = [dwhy EXCEPT ![m] = why]
     /\ UNCHANGED <<bid, epoch, posted, pt, T, apv, accp, accd, fst, phase, pc, bv, runs, lw, lt, hi, ce, stale, left, rd, sreply, ltg>>

AcceptB(m) == /\ inst' = [inst EXCEPT ![m] = "accepted"]
              /\ ik' = [ik EXCEPT ![m] = "bfollow"]
              /\ accd' = accd \union {m}
              /\ UNCHANGED <<bid, epoch, posted, pt, T, apv, accp, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

AcceptR(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      first == phase[t] = "unbound"
      cls == IF (phase[t] = "after") /\ (~ApproveAgain) THEN "follow" ELSE IF KindOf(m) = "approve" THEN "approve" ELSE "plan"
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
     /\ bt' = IF first THEN [bt EXCEPT ![i] = T] ELSE bt
     /\ btf' = IF first /\ (btf[i] < 0) THEN [btf EXCEPT ![i] = T] ELSE btf
     /\ phase' = phase1
     /\ hi' = HiOf(phase1)
     /\ UNCHANGED <<bid, epoch, posted, pt, T, pc, bv, runs, launches, dreply, lw, lt, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* 順 1〜8 に当たるメンションの無い返信（別のスレッドで扱っている・bot が立てた課題のスレッド・依頼のスレッド・リポジトリ違い・cloud・指示文が空）: 何も書かず何もしない。 *)
Silent(m) == UNCHANGED <<bid, epoch, posted, pt, T, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* メンションの付いた返信への返信だけの扱い（課題の無いスレッド・報告スレッドを受けないチャンネル・依頼文が空）。依頼の状態を作らず、課題に書かず、紐づけない。 *)
Reply(m, why) == /\ dreply' = [dreply EXCEPT ![m] = @ + 1]
                 /\ dwhy' = [dwhy EXCEPT ![m] = why]
                 /\ wrote' = [wrote EXCEPT ![m] = IF ReplyDirty THEN @ + 1 ELSE @]
                 /\ UNCHANGED <<bid, epoch, posted, pt, T, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, launches, lw, lt, hi, ce, stale, left, dleft, rd, sreply, ltg>>

(* 作業の後に、作業を始めた時刻と同じか前に書かれた承認の言葉だけの指示: 続きの依頼にせず「作業をもう始めた」を返す（依頼の状態を作らない）。 *)
EarlyT(m) == LET t == ThreadOf(m) IN IF StrictEarly THEN pt[m] < lt[t] ELSE pt[m] <= lt[t]
StartedCase(m) == (~NoStartCheck) /\ (phase[ThreadOf(m)] = "after") /\ (KindOf(m) = "approve") /\ EarlyT(m)
Started(m) == /\ sreply' = [sreply EXCEPT ![m] = @ + 1]
              /\ wrote' = [wrote EXCEPT ![m] = IF StartedWrites THEN @ + 1 ELSE @]
              /\ UNCHANGED <<bid, epoch, posted, pt, T, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, ltg>>

Decide(m) ==
  LET t == ThreadOf(m)
      c == ChanOf(t)
      i == LinkOf(t)
      ml == ~MenOf(m)
      reqKnown == ReqThr(t) /\ ~(ReqAsReport /\ (epoch > 0))
  IN IF SrcOf(m) \in {"I", "K", "M"}
       THEN (IF ((SrcOf(m) = "K") /\ (m \in bid) /\ (~NoBotId)) \/ ((SrcOf(m) = "M") /\ (~NoMarkIgnore)) THEN Silent(m)
             ELSE IF StartedFirst /\ StartedCase(m) THEN Started(m)
             ELSE IF Cp(c) THEN Decline(m, FALSE, "busy") ELSE IF StartedCase(m) THEN Started(m) ELSE AcceptR(m))
     ELSE IF t = "B"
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
     ELSE IF StartedFirst /\ StartedCase(m) THEN Started(m)
     ELSE IF Cp(c) THEN Decline(m, BindOnDecline /\ (bound[i] = "-"), "busy")
     ELSE IF StartedCase(m) THEN Started(m)
     ELSE AcceptR(m)

IsCmt(m) == SrcOf(m) \in {"I", "K", "M"}
IdOf(m) == CASE m = "m1" -> 1 [] m = "m2" -> 2 [] m = "m3" -> 3 [] m = "m4" -> 4
Older(a, b) == (pt[a] < pt[b]) \/ ((pt[a] = pt[b]) /\ (IdOf(a) < IdOf(b)))

(* 課題のコメントは、同じ読み取りで読む未読の読めるものを、作った時刻の古い順（同じ秒は ID の小さい順）に 1 件ずつ当てる。 *)
Deliver(m) ==
  /\ posted[m] >= 0
  /\ dcount[m] < DMAX
  /\ ReadableNow(m)
  /\ (CmtOrderAny \/ (m \in seen) \/ (~IsCmt(m)) \/ (~(\E m2 \in Msgs : IsCmt(m2) /\ (m2 # m) /\ (posted[m2] >= 0) /\ (m2 \notin seen) /\ ReadableNow(m2) /\ Older(m2, m))))
  /\ dcount' = [dcount EXCEPT ![m] = @ + 1]
  /\ IF (~NoOldIgnore) /\ (posted[m] < epoch) /\ ((SrcOf(m) = "S") \/ CmtOldIgnore)
       THEN UNCHANGED <<bid, epoch, posted, pt, T, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>
     ELSE IF (~NoDedupe) /\ (m \in seen)
       THEN UNCHANGED <<bid, epoch, posted, pt, T, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>
     ELSE /\ seen' = seen \union {m}
          /\ Decide(m)

WriteIssue(m) == /\ inst[m] = "accepted"
                 /\ inst' = [inst EXCEPT ![m] = "wrote"]
                 /\ wrote' = [wrote EXCEPT ![m] = @ + 1]
                 /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* 課題に書く前の失敗（課題にコメントを付けられない・承認を受け付けるときに課題を読めない）。最初の指示なら紐づけを外す（request.md の F8「紐づけ」）。
   課題のコメントは受け付けに失敗しても読み直さない（CmtRetryFailed は壊した版）。 *)
FailWrite(m) ==
  LET t == ThreadOf(m)
      i == LinkOf(t)
      un == (m \in fst) /\ (~NoUnbind)
      phase1 == [phase EXCEPT ![t] = "unbound"]
  IN /\ inst[m] = "accepted"
     /\ inst' = [inst EXCEPT ![m] = "failed"]
     /\ seen' = IF (SrcOf(m) = "S") \/ CmtRetryFailed THEN seen \ {m} ELSE seen
     /\ bound' = IF un THEN [bound EXCEPT ![i] = "-"] ELSE bound
     /\ bt' = IF un THEN [bt EXCEPT ![i] = -1] ELSE bt
     /\ phase' = IF un THEN phase1 ELSE phase
     /\ hi' = HiOf(phase')
     /\ accd' = IF un THEN accd \ {m} ELSE accd
     /\ fst' = IF un THEN fst \ {m} ELSE fst
     /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, ik, apv, accp, btf, pc, bv, runs, wrote, launches, dreply, lw, lt, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

Rec(m, ph) == [t |-> ThreadOf(m), word |-> (KindOf(m) = "approve"), early |-> (pt[m] <= ltg[ThreadOf(m)]), kind |-> ik[m], cur |-> PlanFull(LinkOf(ThreadOf(m))), approved |-> accp[m], phaseAt |-> ph, workBefore |-> lw[ThreadOf(m)]]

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
               /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, lw, lt, hi, ce, stale, left, dleft, dwhy, sreply, ltg>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "running"]
               /\ launches' = [launches EXCEPT ![m] = @ + 1]
               /\ stale' = (stale \/ ((ik[m] = "approve") /\ (PlanFull(i) # accp[m])))
               /\ runs' = runs \union {Rec(m, phase[t])}
               /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
               /\ phase' = IF (ik[m] = "approve") /\ (~NoAfter) THEN [phase EXCEPT ![t] = "after"] ELSE phase
               /\ lw' = IF ik[m] = "approve" THEN [lw EXCEPT ![t] = TRUE] ELSE lw
               /\ lt' = IF ik[m] = "approve" THEN [lt EXCEPT ![t] = T] ELSE lt
               /\ ltg' = IF ik[m] = "approve" THEN [ltg EXCEPT ![t] = T] ELSE ltg
               /\ hi' = HiOf(phase')
               /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, pc, bv, wrote, dreply, ce, left, dleft, dwhy, sreply>>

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
               /\ lt' = [lt EXCEPT ![t] = T]
               /\ ltg' = [ltg EXCEPT ![t] = T]
               /\ hi' = HiOf(phase')
               /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, pc, bv, wrote, dreply, ce, stale, left, dleft, rd, dwhy, sreply>>
          ELSE /\ inst' = [inst EXCEPT ![m] = "failed"]
               /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

(* 起動できない失敗（claude にログインしていない等）。承認では課題を読めた後なので rd は "ok"。作業の後には進まない（FailAfter は壊した版）。 *)
FailStart(m) ==
  LET t == ThreadOf(m)
      aft == FailAfter /\ (ik[m] = "approve")
  IN /\ inst[m] = "wrote"
     /\ inst' = [inst EXCEPT ![m] = "failed"]
     /\ rd' = [rd EXCEPT ![m] = IF ik[m] = "approve" THEN "ok" ELSE @]
     /\ phase' = IF aft THEN [phase EXCEPT ![t] = "after"] ELSE phase
     /\ hi' = HiOf(phase')
     /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, pc, bv, runs, wrote, launches, dreply, lw, lt, ce, stale, left, dleft, dwhy, sreply, ltg>>

PlanAdds(m, q) == (ik[m] = "plan") /\ (q = "plan") /\ (pc[LinkOf(ThreadOf(m))] < PCMAX)

(* 結果を返す。lg = TRUE はその実行が止まらずに残ること。 *)
Finish(m, q, lg) == /\ inst[m] = "running"
                    /\ inst' = [inst EXCEPT ![m] = "returned"]
                    /\ pc' = IF PlanAdds(m, q) THEN [pc EXCEPT ![LinkOf(ThreadOf(m))] = @ + 1] ELSE pc
                    /\ ce' = IF PlanAdds(m, q) THEN [ce EXCEPT ![LinkOf(ThreadOf(m))] = 0] ELSE ce
                    /\ left' = IF lg THEN left \union {m} ELSE left
                    /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, bv, runs, wrote, launches, dreply, lw, lt, hi, stale, dleft, rd, dwhy, sreply, ltg>>

(* 時間の上限で打ち切る。lg = TRUE は止められずに残ること。 *)
Cut(m, lg) == /\ inst[m] = "running"
              /\ inst' = [inst EXCEPT ![m] = "cut"]
              /\ left' = IF lg THEN left \union {m} ELSE left
              /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, dleft, rd, dwhy, sreply, ltg>>

(* 残った実行が止まったと確かめられる *)
LeftStops(m) == /\ m \in left
                /\ left' = left \ {m}
                /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, dleft, rd, dwhy, sreply, ltg>>

(* 再起動: 動いている指示は打ち切り。動いていた実行は止めるが、止められないものが残る。前から残った実行も止めるが、止められないものが残る。
   読んだ課題のコメントは読み直さない（seen を残す。CmtReread は壊した版）。紐づけ・紐づけを記録した時刻・作業の前後・作業を始めた時刻・bot が書いたコメントの ID は保つ（RestartReset はそれぞれを失う壊した版）。 *)
Restart == /\ epoch < EMAX
           /\ epoch' = epoch + 1
           /\ seen' = IF CmtReread THEN {} ELSE {m \in seen : SrcOf(m) \in {"I", "K", "M"}}
           /\ inst' = [m \in Msgs |-> IF inst[m] \in ACT THEN "cut" ELSE inst[m]]
           /\ \E S \in SUBSET {m \in Msgs : inst[m] = "running"}, K \in SUBSET left : left' = K \union S
           /\ bound' = IF RestartReset = "bound" THEN Bound0 ELSE bound
           /\ phase' = IF RestartReset = "phase" THEN Phase0 ELSE phase
           /\ bt' = IF RestartReset = "bt" THEN [i \in Issues |-> -1] ELSE bt
           /\ lt' = IF RestartReset = "lt" THEN [t \in Threads |-> -1] ELSE lt
           /\ bid' = IF RestartReset = "bid" THEN {} ELSE bid
           /\ hi' = HiOf(phase')
           /\ UNCHANGED <<ltg, posted, pt, T, dcount, ik, apv, accp, accd, fst, btf, pc, bv, runs, wrote, launches, dreply, lw, ce, stale, dleft, rd, dwhy, sreply>>

EditPlanComment(i) == /\ i \in PIssues
                      /\ pc[i] > 0
                      /\ ce[i] < CEMAX
                      /\ ce' = [ce EXCEPT ![i] = @ + 1]
                      /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, stale, left, dleft, rd, dwhy, sreply, ltg>>

EditBody(i) == /\ i \in PIssues
               /\ bv[i] < BVMAX
               /\ bv' = [bv EXCEPT ![i] = @ + 1]
               /\ UNCHANGED <<bid, epoch, posted, pt, T, dcount, seen, inst, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply, ltg>>

Next == \/ \E m \in Msgs : Post(m) \/ Deliver(m) \/ WriteIssue(m) \/ FailWrite(m) \/ Launch(m) \/ FailRead(m) \/ FailStart(m) \/ LeftStops(m)
        \/ \E m \in Msgs, lg \in BOOLEAN : Cut(m, lg)
        \/ \E m \in Msgs, q \in {"plan", "question"}, lg \in BOOLEAN : Finish(m, q, lg)
        \/ Restart
        \/ Tick
        \/ \E i \in Issues : EditBody(i) \/ EditPlanComment(i)

Spec_ == Init /\ [][Next]_vars

(* 性質 *)
Touch(m) == m \in accd
OneThreadPerIssue == \A m1, m2 \in Msgs : (Touch(m1) /\ Touch(m2) /\ (LinkOf(ThreadOf(m1)) = LinkOf(ThreadOf(m2)))) => (ThreadOf(m1) = ThreadOf(m2))
OneActivePerChannel == \A c \in Chans : Cardinality({m \in Msgs : ((inst[m] \in ACT) \/ (m \in left)) /\ (ChanOf(ThreadOf(m)) = c)}) <= 1
NoStaleLaunch == \A r \in runs : (r.kind = "approve") => (r.cur = r.approved)
PhaseOrder == \A r \in runs : /\ (r.kind \in {"plan", "approve"}) => (r.phaseAt = "before")
                             /\ (r.kind = "follow") => r.workBefore
AtMostOnce == \A m \in Msgs : (wrote[m] <= 1) /\ (launches[m] <= 1) /\ (dreply[m] <= 1) /\ (sreply[m] <= 1)
DeclineIsClean == \A m \in Msgs : (inst[m] = "declined") => ((launches[m] = 0) /\ ((wrote[m] = 0) \/ (rd[m] = "chg")))
LaunchAfterWrite == \A m \in Msgs : (launches[m] >= 1) => (wrote[m] >= 1)
LaunchNeedsRead == \A m \in Msgs : ((ik[m] = "approve") /\ (launches[m] >= 1)) => (rd[m] = "ok")
AfterNeedsLaunch == \A t \in Threads : (phase[t] = "after") <=> (\E m \in Msgs : (ThreadOf(m) = t) /\ (ik[m] = "approve") /\ (launches[m] >= 1))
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

(* 作業をもう始めた: 作業の後に、作業を始めた時刻と同じか前に書かれた承認の言葉だけの指示は、続きの依頼として起動しない（Slack と課題のコメントの両方から同じ計画の承認が来ても 2 回目の作業は起きない）。
   書かれた時刻 pt と作業を始めた時刻 lt を秒で比べ、同じ秒は前に倒す。 *)
StartedOnce == \A r \in runs : (r.kind = "follow") => ~(r.word /\ r.early)
(* 作業をもう始めたを返した指示は、課題に書かず・作業を頼まず・依頼の状態を作らない。 *)
StartedClean == [][\A m \in Msgs : (sreply'[m] = sreply[m] + 1) =>
                    ((inst'[m] = inst[m]) /\ (wrote'[m] = wrote[m]) /\ (launches'[m] = launches[m]) /\ (dreply'[m] = dreply[m]) /\ ((m \in accd') = (m \in accd)) /\ (bound' = bound) /\ (phase' = phase))]_vars
(* 1 本の報告スレッドで、承認による作業の起動は 1 回だけ（承認の後は続きの依頼）。 *)
ApproveLaunchOnce == \A t \in Threads : Cardinality({m \in Msgs : (ThreadOf(m) = t) /\ (ik[m] = "approve") /\ (launches[m] >= 1)}) <= 1

(* メンションの無い返信が順 1〜8 に当たる（bot が立てた課題のスレッド・依頼のスレッド・リポジトリ違い・cloud・別のスレッドに紐づいた課題・指示文が空）とき、
   最初に届いた処理は何も書かず・何も受け付けず・紐づけも作業の前後も動かさない。 *)
Sit(m) == LET t == ThreadOf(m) IN (t = "B") \/ ReqThr(t) \/ RepoBad(t) \/ CloudChan(ChanOf(t)) \/ (bound[LinkOf(t)] \notin {"-", t}) \/ (KindOf(m) = "empty")
NoMentionQuiet == [][\A m \in Msgs :
                      ((SrcOf(m) = "S") /\ (~MenOf(m)) /\ (dcount'[m] = dcount[m] + 1) /\ (m \notin seen) /\ Sit(m)) =>
                        ((inst'[m] = inst[m]) /\ (wrote'[m] = wrote[m]) /\ (launches'[m] = launches[m]) /\ (dreply'[m] = dreply[m]) /\ (sreply'[m] = sreply[m])
                         /\ ((m \in accd') = (m \in accd)) /\ (bound' = bound) /\ (phase' = phase))]_vars
(* メンションの付いた返信でも、課題の無いスレッド・報告スレッドを受けないチャンネル・依頼文が空は、返信だけで依頼の状態を作らず・課題に書かず・紐づけない。 *)
ReplyOnlyClean == [][\A m \in Msgs :
                      ((dwhy'[m] \in {"nothread", "cloud", "empty"}) /\ (dwhy[m] # dwhy'[m])) =>
                        ((inst' = inst) /\ (wrote' = wrote) /\ (launches' = launches) /\ (accd' = accd) /\ (bound' = bound) /\ (phase' = phase) /\ (sreply' = sreply))]_vars
(* 親投稿が bot へのメンションのスレッドは、依頼が断られた・失敗した・未作成でも、bot を起動し直しても、報告スレッドにしない。 *)
ReqThreadNeverReport == \A m \in Msgs : ReqThr(ThreadOf(m)) => ((m \notin accd) /\ (wrote[m] = 0) /\ (launches[m] = 0) /\ (bound[LinkOf(ThreadOf(m))] # ThreadOf(m)))
(* 止めていたあいだの Slack の返信は拾わない（起動した後に届いても何も受け付けない・返さない）。 *)
SlackOldIgnored == [][\A m \in Msgs :
                        ((SrcOf(m) = "S") /\ (posted[m] >= 0) /\ (posted[m] < epoch) /\ (dcount'[m] = dcount[m] + 1)) =>
                          ((inst'[m] = inst[m]) /\ (wrote'[m] = wrote[m]) /\ (launches'[m] = launches[m]) /\ (dreply'[m] = dreply[m]) /\ (sreply'[m] = sreply[m]) /\ ((m \in accd') = (m \in accd)))]_vars
(* 課題のコメントを指示として受けるのは、報告スレッドに紐づけた課題の、今の紐づけを記録した秒と同じか後に作られた、作業のリポジトリが今の設定と同じで実行の方法が local のものだけ。 *)
CommentBoundOnly == [][\A m \in Msgs : ((SrcOf(m) = "I") /\ (m \notin accd) /\ (m \in accd')) => ReadableTrue(m)]_vars
(* 読めるコメントは、止めていたあいだに作られたものも起動した後に読み、捨てない。 *)
CommentNeverDropped == [][\A m \in Msgs : ((SrcOf(m) = "I") /\ (dcount'[m] = dcount[m] + 1) /\ (m \notin seen) /\ ReadableTrue(m)) => (m \in seen')]_vars
(* 受け付けに失敗したコメントは読み直さない（受け付け直さない）。 *)
FailedCommentFinal == [][\A m \in Msgs : ((SrcOf(m) = "I") /\ (inst[m] = "failed")) => (inst'[m] = "failed")]_vars
(* 一度読んだコメントは、bot を起動し直しても読み直さない。 *)
CommentSeenKept == [][\A m \in Msgs : ((SrcOf(m) = "I") /\ (m \in seen)) => (m \in seen')]_vars

(* 作業をもう始めたは、動いている依頼・残った実行が無いときだけ返す（動いていれば断る。Q-S-078 の推奨 A・決定表 31 行目）。 *)
StartedNotWhenBusy == [][\A m \in Msgs : (sreply'[m] = sreply[m] + 1) => (~RealBusy(ChanOf(ThreadOf(m))))]_vars
(* bot が書いたコメント（bot が書いたコメントの ID で見分ける。bot を起動し直しても）と、結果のコメントの印を含むコメントは、/slackbot で始まっても指示にしない。 *)
BotCommentIgnored == \A m \in Msgs : (SrcOf(m) \in {"K", "M"}) => ((m \notin accd) /\ (inst[m] = "none") /\ (wrote[m] = 0) /\ (launches[m] = 0) /\ (dreply[m] = 0) /\ (sreply[m] = 0))
(* bot を起動し直しても、紐づけを記録した時刻・作業を始めた時刻・bot が書いたコメントの ID は変わらない。 *)
RestartKeeps == [][(epoch' # epoch) => ((bt' = bt) /\ (btf' = btf) /\ (lt' = lt) /\ (bid' = bid))]_vars
(* 同じ読み取りで 2 件以上の課題のコメントを読むなら、作った時刻の古い順（同じ秒は ID の順）に当てる。 *)
CommentsInOrder == [][\A m \in Msgs : (IsCmt(m) /\ (m \notin seen) /\ (dcount'[m] = dcount[m] + 1)) =>
                      (~(\E m2 \in Msgs : IsCmt(m2) /\ (m2 # m) /\ (posted[m2] >= 0) /\ (m2 \notin seen) /\ ReadableTrue(m2) /\ ((pt[m2] < pt[m]) \/ ((pt[m2] = pt[m]) /\ (IdOf(m2) < IdOf(m))))))]_vars

(* 到達の確かめ用 *)
NoWorkReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "approve"))
NoFollowReturned == ~(\E m \in Msgs : (inst[m] = "returned") /\ (ik[m] = "follow"))
NoStaleDecline == ~(\E m \in Msgs : (ik[m] = "approve") /\ (inst[m] = "declined") /\ (m \in accd) /\ (wrote[m] = 1))
NoLeftDeclined == dleft = {}
NoRetryApprove == ~(\E m1, m2 \in Msgs : (m1 # m2) /\ (ThreadOf(m1) = ThreadOf(m2)) /\ (inst[m1] = "failed") /\ (wrote[m1] = 1) /\ (ik[m1] = "approve") /\ (rd[m1] = "ok") /\ (ik[m2] = "approve") /\ (inst[m2] = "accepted") /\ (phase[ThreadOf(m1)] = "before"))
NoReadFail == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 1) /\ (ik[m] = "approve") /\ (rd[m] = "-"))
NoUnbound == ~(\E m \in Msgs : (inst[m] = "failed") /\ (wrote[m] = 0) /\ (ik[m] # "-") /\ (m \notin accd))
NoStartedReply == ~(\E m \in Msgs : sreply[m] >= 1)
NoStoppedComment == ~(\E m \in Msgs : (SrcOf(m) = "I") /\ (posted[m] >= 0) /\ (posted[m] < epoch) /\ (m \in accd))
NoMentionlessAccept == ~(\E m \in Msgs : (SrcOf(m) = "S") /\ (~MenOf(m)) /\ (m \in accd) /\ (ThreadOf(m) # "B"))
NoCmtWork == ~(\E m \in Msgs : (SrcOf(m) = "I") /\ (ik[m] = "approve") /\ (inst[m] = "returned"))
NoCmtFollow == ~(\E m \in Msgs : (SrcOf(m) = "I") /\ (ik[m] = "follow") /\ (inst[m] = "returned"))
NoMentionlessBusy == ~(\E m \in Msgs : (SrcOf(m) = "S") /\ (~MenOf(m)) /\ (dwhy[m] = "busy"))
NoSilentXthread == ~(\E m \in Msgs : (SrcOf(m) = "S") /\ (~MenOf(m)) /\ (ThreadOf(m) = "R2") /\ (m \in seen) /\ (inst[m] = "none") /\ (bound["I"] = "R1"))
NoBSeen == ~(\E m \in Msgs : (ThreadOf(m) = "B") /\ (~MenOf(m)) /\ (m \in seen))
NoReplyNothread == ~(\E m \in Msgs : (dwhy[m] = "nothread") /\ (ThreadOf(m) = "RM"))
NoReplyCloud == ~(\E m \in Msgs : dwhy[m] = "cloud")
NoReplyEmpty == ~(\E m \in Msgs : dwhy[m] = "empty")
NoQuietEmpty == ~(\E m \in Msgs : (KindOf(m) = "empty") /\ (m \in seen) /\ (dreply[m] = 0))
NoReqAfterRestart == ~(\E m \in Msgs : ReqThr(ThreadOf(m)) /\ (dwhy[m] = "nothread") /\ (posted[m] >= 1))
NoReqQuiet == ~(\E m \in Msgs : ReqThr(ThreadOf(m)) /\ (m \in seen) /\ (dreply[m] = 0))
NoRebind == ~(\E i \in Issues : (bt[i] > btf[i]) /\ (btf[i] >= 0) /\ (bound[i] # "-"))
NoCmtAccepted == ~(\E m \in Msgs : (SrcOf(m) = "I") /\ (ThreadOf(m) = "R1") /\ (m \in accd))
NoCmtFailed == ~(\E m \in Msgs : (SrcOf(m) = "I") /\ (inst[m] = "failed"))
NoTieStarted == ~(\E m \in Msgs : (sreply[m] >= 1) /\ (pt[m] = lt[ThreadOf(m)]))
NoEarlierStarted == ~(\E m \in Msgs : (sreply[m] >= 1) /\ (pt[m] < lt[ThreadOf(m)]))
NoLateFollow == ~(\E m \in Msgs : (ik[m] = "follow") /\ (KindOf(m) = "approve") /\ (m \in accd) /\ (pt[m] > lt[ThreadOf(m)]))
NoOldSlack == ~(\E m \in Msgs : (SrcOf(m) = "S") /\ (posted[m] >= 0) /\ (posted[m] < epoch) /\ (dcount[m] >= 1))
NoBotSeen == ~(\E m \in Msgs : (SrcOf(m) = "K") /\ (m \in seen))
NoMarkSeen == ~(\E m \in Msgs : (SrcOf(m) = "M") /\ (m \in seen))
NoDoubleBusy == ~(\E m \in Msgs : (KindOf(m) = "approve") /\ (dwhy[m] = "busy") /\ (lt[ThreadOf(m)] >= 0) /\ (pt[m] <= lt[ThreadOf(m)]))
NoCmtPairSeen == ~(\E m1, m2 \in Msgs : IsCmt(m1) /\ IsCmt(m2) /\ (m1 # m2) /\ (m1 \in seen) /\ (m2 \in seen) /\ ((pt[m1] < pt[m2]) \/ ((pt[m1] = pt[m2]) /\ (IdOf(m1) < IdOf(m2)))))
NoKeptTimes == ~((epoch >= 1) /\ (\E t \in Threads : lt[t] >= 0) /\ (\E i \in Issues : bt[i] >= 0))
====
