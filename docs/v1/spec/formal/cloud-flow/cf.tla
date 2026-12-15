---- MODULE cf ----
(* クラウドの形の依頼の状態の遷移（v1・周 9。Q-S-058 断る・Q-S-060 状態の遷移だけ）。周 12 の 1 回目で、終わりの返信を 1 回だけにする性質（ReplyOnce）・
   見回りは待つ時間を過ぎた後だけ（PatrolOnTime）・断った依頼は課題もコメントも書かない（RefNoWrite）を足し、TerminalStable の例外を失敗した発言の再送の歩だけに絞った。
   周 13 の 2 回目: 作業が書いたコメントだけを結果にし、ほかの人の印の付いたコメントは返さない（cloud.md:66-68・Q-S-067）を足した（第三者のコメント fake・
   性質 WorkOnlyResult。既定は第三者のコメントが起きない FakeOn が偽で、状態の数を増やさない）。
   周 16 の 1 回目: コメントの cloud.md・scope.md の行番号を今の本文に合わせ直した。G3-21（Q-D-102 の反映。作業が同じ課題の別の依頼の印のコメントを後から付けても、今の依頼の結果にしない）の
   ため、別の依頼の印のコメント oth（既定は起きない OthOn が偽で、状態の数を増やさない）と、取り違える壊し方 OthCounts を足した。性質は WorkOnlyResult（1 文を、その依頼自身の印に直した）。
   根拠: cloud.md「共通」の「依頼の状態」（35-57 行）・G1〜G5 の「状態遷移」「エラー」「呼ぶ側の分岐」・G2「測る値」・決定表 8〜11・14・16 行目。
   状態: none 届いていない・acc 受け付けた・wrote 課題に書いた・work 作業中・done 結果を返した・cut 打ち切った・fail 失敗した・ref 断った。
   返す文の違いと、失敗の文を課題に書くか（続きの依頼では課題に書かない。cloud.md:417・Q-D-050）はモデルにしない（Q-S-060。依頼の状態を変えない）。
   依頼 m1: 課題 i1 の新しい依頼 / m2・m3: i1 への続きの依頼 / m4: 課題 i2 の新しい依頼。Msgs に入れたものだけ動く。
   書き方の注: 演算子の後ろに空白を置かない形（/\x）で書いている。意味は通常の書き方と同じ。 *)
EXTENDS Naturals, FiniteSets

CONSTANTS Msgs,
          PendBusy,      (* TRUE: 受け付けた・課題に書いた の依頼も動いている依頼に数える（cloud.md:43-45・G4-13） *)
          GlobalBusy,    (* TRUE: 別の課題の依頼も数える（仕様は数えない。cloud.md:48・G4-4） *)
          ReacceptCheck, (* TRUE: コメントを付けられずに失敗した続きの依頼の再送を受け付け直すとき、届いた時点で断るかを決め直す（cloud.md:126・:422・:43） *)
          Dedup,         (* TRUE: 同じ発言の再送では課題・コメントを足さない（G1・G4「エラー」） *)
          StrayIgnore,   (* TRUE: 作業を頼むコメントで起動した実行でない実行の終わりの知らせでは状態を変えない（G2「エラー」） *)
          GuardTerminal, (* TRUE: 終わりの状態の依頼への知らせでは何もしない（G2・G3・G5「呼ぶ側の分岐」） *)
          CancelCut,     (* TRUE: 取り消し・時間切れの知らせは打ち切ったにする（G5。偽は失敗にする形） *)
          PatrolOn       (* TRUE: 見回りが、待つ時間を過ぎた依頼を失敗にする（cloud.md:52-56・G2「エラー」） *)

NONE == "none"
ACC == "acc"
WROTE == "wrote"
WORK == "work"
DONE == "done"
CUT == "cut"
FAIL == "fail"
REF == "ref"
IDLE == "idle"
BUSYA == "active"
UNDEC == "-"
ISSUE == "issue"
OTHERR == "other"
RNONE == "none"
QUEUED == "queued"
RUNNING == "running"
NOSTART == "nostart"
ENDED == "ended"
KOK == "ok"
KCANCEL == "cancel"
KBAD == "bad"
PATROL == "patrol"
M1 == "m1"
M2 == "m2"
M3 == "m3"
M4 == "m4"
SetM123 == { M1, M2, M3 }
SetM124 == { M1, M2, M4 }
Kinds == { KOK, KCANCEL, KBAD }

Issue(m) == IF m = M4 THEN "i2" ELSE "i1"
New(m)   == m \in { M1, M4 }
Iss      == { Issue(m) : m \in Msgs }
Active   == { ACC, WROTE, WORK }
Ends     == { DONE, CUT, FAIL, REF }

VARIABLES st, run, evt, cm, ask, halted, waited, why, dup, issueN, comN, busyAt, endBy, hit, renoted, lost, strays, cmSeen, endN, fake, oth
vars == <<st, run, evt, cm, ask, halted, waited, why, dup, issueN, comN, busyAt, endBy, hit, renoted, lost, strays, cmSeen, endN, fake, oth>>
gh == <<run, evt, cm, renoted, lost, strays, fake, oth>>
ghost == <<endBy, hit, cmSeen, endN>>

(* run: その依頼の workflow の実行（none・queued・running・nostart 起動しない・ended）。evt: 受付に届く前の終わりの知らせ（none か ok・cancel・bad）。
   cm: 課題に、作業（claude-code-action）が書いた、その依頼の印の付いた結果のコメントがある。ask: 作業を頼むコメントを付けた数。halted: 受付の応答の後の処理が途中で止まった。
   waited: 待つ時間（60 分）を過ぎた。why: 失敗の理由（課題・コメントを作れなかった issue・ほか other）。dup: 同じ発言の再送が届いた（1 回まで）。
   fake: 作業のリポジトリにコメントできるほかの人（第三者）が、その依頼の印と要約の目印を付けたコメントを、課題に付けた（FakeOn が真のときだけ起きる）。結果のコメントにはしない（cloud.md:66-68）。
   oth: 作業が、同じ課題の別の依頼の印のコメントを、課題に付けた（OthOn が真のときだけ起きる）。その依頼の結果のコメントにはしない（G3-21・cloud.md:64・:66-68）。
   busyAt・endBy・hit・cmSeen・endN: 幽霊（断るかを決めた時点の課題の様子・状態を変えた知らせの種類か見回り（patrol）・無関係な実行の知らせで状態を変えた・
   終わりの知らせを受けて状態を変えた時点で、課題に作業が書いた印の付いた結果のコメントがあったか。知らせを受けた後に cm が変わっても動かない・
   知らせか見回りで依頼を終わらせてスレッドへ終わりの返信を書いた回数）。
   renoted: 同じ知らせの送り直しか利用者のやり直しが起きた（1 回まで）。lost: 失われた知らせの数（1 まで）。strays: 無関係な実行の知らせの数（1 まで）。 *)
Init == /\st = [m \in Msgs |-> NONE]
        /\run = [m \in Msgs |-> RNONE]
        /\evt = [m \in Msgs |-> NONE]
        /\cm = [m \in Msgs |-> FALSE]
        /\ask = [m \in Msgs |-> 0]
        /\halted = [m \in Msgs |-> FALSE]
        /\waited = [m \in Msgs |-> FALSE]
        /\why = [m \in Msgs |-> UNDEC]
        /\dup = [m \in Msgs |-> FALSE]
        /\issueN = [m \in Msgs |-> 0]
        /\comN = [m \in Msgs |-> 0]
        /\busyAt = [m \in Msgs |-> UNDEC]
        /\endBy = [m \in Msgs |-> NONE]
        /\hit = [m \in Msgs |-> FALSE]
        /\renoted = [m \in Msgs |-> FALSE]
        /\lost = 0
        /\strays = 0
        /\cmSeen = [m \in Msgs |-> FALSE]
        /\endN = [m \in Msgs |-> 0]
        /\fake = [m \in Msgs |-> FALSE]
        /\oth = [m \in Msgs |-> FALSE]

(* 仕様の意味での「動いている依頼」（cloud.md:43-45）: 同じ課題に先に届いた、終わりの状態でない依頼 *)
SemActive(i, r) == \E w \in Msgs : (w # r) /\(Issue(w) = i) /\(st[w] \in Active)
Reason(i, r)    == IF SemActive(i, r) THEN BUSYA ELSE IDLE
InI(w, i) == GlobalBusy \/(Issue(w) = i)
Busy(i, r) == \E w \in Msgs : (w # r) /\InI(w, i) /\((st[w] = WORK) \/(PendBusy /\(st[w] \in { ACC, WROTE })))

Decide(r) ==
  /\st' = [st EXCEPT ![r] = IF Busy(Issue(r), r) THEN REF ELSE ACC]
  /\busyAt' = [busyAt EXCEPT ![r] = Reason(Issue(r), r)]

AddIssue(r) == IF New(r)
               THEN (issueN' = [issueN EXCEPT ![r] = @ + 1]) /\(comN' = comN)
               ELSE (comN' = [comN EXCEPT ![r] = @ + 1]) /\(issueN' = issueN)

(* 届いた時点で課題・コメントに書くか。仕様は、断る依頼には書かない（cloud.md:44）。
   cfg で DeliverWrites <- DeliverWritesBad と置き換えた形（断る依頼にもコメントを付ける）を陽性対照にする *)
DeliverWrites(r) == UNCHANGED <<issueN, comN>>
DeliverWritesBad(r) == IF Busy(Issue(r), r) THEN AddIssue(r) ELSE UNCHANGED <<issueN, comN>>

(* 発言が受付に届く。続きの依頼は課題があるときだけ依頼になる（G1「入出力」・決定表 12 行目） *)
Deliver(r) ==
  /\st[r] = NONE
  /\(New(r) \/((issueN[M1] >= 1) /\(st[M1] # ACC)))
  /\Decide(r)
  /\DeliverWrites(r)
  /\UNCHANGED <<gh, ask, halted, waited, why, dup, ghost>>

Reaccept(r) ==
  /\IF ReacceptCheck
    THEN Decide(r)
    ELSE (st' = [st EXCEPT ![r] = ACC]) /\(busyAt' = [busyAt EXCEPT ![r] = Reason(Issue(r), r)])
  /\why' = [why EXCEPT ![r] = UNDEC]
  /\UNCHANGED <<issueN, comN>>
(* 受け付け直さない再送は落とす。見回りが失敗にした依頼（why = OTHERR）の再送もここで落とす。
   それは scope.md:56（cloud.md:128・:423）が範囲の外とした場面——作成が戻らない場合（根拠 Q-S-068）も、作成の前に受付の処理が止まった場合（根拠 既定の線）も——で、
   cloud.md:126 の括弧は、見回りが `受け付けた` の依頼を失敗にした発言を、受け付け直す決まりから除く（その後の扱いは :128 の範囲の外）。
   モデルは受け付け直さない側を選ぶ。これはモデルの選び方で、性質にしない *)
DropDup(r) ==
  /\IF (~Dedup) /\(st[r] \in { WROTE, WORK, DONE, CUT, FAIL }) THEN AddIssue(r) ELSE UNCHANGED <<issueN, comN>>
  /\UNCHANGED <<st, why, busyAt>>

(* Q-S-063（cloud.md:46）: 断った発言の印（チャンネルの ID と発言の時刻）は覚え、Slack が送り直した同じ発言を受け付け直さない。
   cfg で RefRemember <- NoRemember と置き換えた形（印を覚えず、送り直しが届いた時点で決め直す）を陽性対照にする *)
RefRemember == TRUE
NoRemember == FALSE

(* 再送を受け付け直す依頼: 課題か続きの依頼のコメントを作れずに失敗した発言だけ（cloud.md:126・:422）。
   cfg で ReacceptNeeds <- ReacceptDone（結果を返した発言も）と置き換えた形を陽性対照にする *)
ReacceptNeeds(r) == (st[r] = FAIL) /\(why[r] = ISSUE)
ReacceptDone(r) == st[r] = DONE

(* Slack の再送（1 回まで）。課題か続きの依頼のコメントを作れずに失敗した発言は受け付け直す（cloud.md:126・:422）。
   課題を立てた後に作業を頼むコメントを付けられずに失敗した発言は受け付け直さない（cloud.md:127）。
   見回りが失敗にした依頼の再送は範囲の外（上の DropDup の注） *)
Redeliver(r) ==
  /\st[r] # NONE
  /\~dup[r]
  /\dup' = [dup EXCEPT ![r] = TRUE]
  /\IF ReacceptNeeds(r) \/((~RefRemember) /\(st[r] = REF)) THEN Reaccept(r) ELSE DropDup(r)
  /\UNCHANGED <<gh, ask, halted, waited, ghost>>

(* 課題を立てる（続きの依頼はコメントを付ける）・作れずに失敗する・応答の後の処理が止まる（G1・G4「エラー」・Q-S-034） *)
WriteOk(r)   == (st' = [st EXCEPT ![r] = WROTE]) /\AddIssue(r) /\(why' = why) /\(halted' = halted)
WriteBad(r)  == (st' = [st EXCEPT ![r] = FAIL]) /\(why' = [why EXCEPT ![r] = ISSUE]) /\UNCHANGED <<issueN, comN, halted>>
WriteHalt(r) == (halted' = [halted EXCEPT ![r] = TRUE]) /\UNCHANGED <<st, why, issueN, comN>>
Write(r) ==
  /\st[r] = ACC
  /\~halted[r]
  /\(WriteOk(r) \/WriteBad(r) \/WriteHalt(r))
  /\UNCHANGED <<gh, ask, waited, dup, busyAt, ghost>>

(* 作業を頼むコメントを付けて作業中に進める（G1・G4）。1 件の依頼に作業を頼むコメントは 1 回だけ
   （cloud.md:57。読む手順と書く順は実装に任せるので、付ける前に読む手順はモデルにしない。D-S-002）。
   状態を書く順とコメントを付ける順は決まっていないので、どちらの途中でも止まりうる。
   止まった処理はやり直さず、見回りが失敗にする（cloud.md:52-56・:152）。cfg で HaltRetry <- RetryOn と置き換えた形
   （止まった処理をやり直してコメントを付け直す）を陽性対照にする *)
HaltRetry == FALSE
RetryOn == TRUE
Attach(r) == /\ask' = [ask EXCEPT ![r] = @ + 1]
             /\run' = [run EXCEPT ![r] = IF run[r] = RNONE THEN QUEUED ELSE run[r]]
StartOk(r)    == Attach(r) /\(st' = [st EXCEPT ![r] = WORK]) /\(why' = why) /\(halted' = halted)
StartBad(r)   == (st' = [st EXCEPT ![r] = FAIL]) /\(why' = [why EXCEPT ![r] = OTHERR]) /\UNCHANGED <<ask, run, halted>>
StartHaltS(r) == (st' = [st EXCEPT ![r] = WORK]) /\(halted' = [halted EXCEPT ![r] = TRUE]) /\UNCHANGED <<ask, run, why>>
StartHaltC(r) == Attach(r) /\(halted' = [halted EXCEPT ![r] = TRUE]) /\UNCHANGED <<st, why>>
Start(r) ==
  /\st[r] = WROTE
  /\(HaltRetry \/(~halted[r]))
  /\(StartOk(r) \/StartBad(r) \/StartHaltS(r) \/StartHaltC(r))
  /\UNCHANGED <<evt, cm, renoted, lost, strays, fake, oth, waited, dup, issueN, comN, busyAt, ghost>>

(* GitHub Actions: workflow が起動する（起動しないこともある。G2「エラー」） *)
BeginRun(r) ==
  /\run[r] = QUEUED
  /\\E k \in { RUNNING, NOSTART } : run' = [run EXCEPT ![r] = k]
  /\UNCHANGED <<st, evt, cm, renoted, lost, strays, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 作業が課題に結果のコメント（その依頼の印つき）を付ける *)
PostC(r) ==
  /\run[r] = RUNNING
  /\~cm[r]
  /\cm' = [cm EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, run, evt, renoted, lost, strays, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 作業のリポジトリにコメントできる第三者が、その依頼の印と要約の目印を付けたコメントを課題に付ける（cloud.md:66-68・G3-19・Q-S-067。1 件の依頼に 1 回まで）。
   FakeOn が偽（既定）なら起きない。cfg で FakeOn <- FakeOnTrue と置き換えた本体 cf_tp と到達の確かめが、第三者のコメントがある実行を検査する *)
FakeOn == FALSE
FakeOnTrue == TRUE
Fake(r) ==
  /\FakeOn
  /\~fake[r]
  /\st[r] \in { WROTE, WORK }
  /\fake' = [fake EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, run, evt, cm, renoted, lost, strays, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 作業が、同じ課題の別の依頼（作業を頼むコメントを付けた依頼）の印と要約の目印を付けたコメントを、課題に付ける
   （G3-21・cloud.md:64・:66-68・Q-D-102。その依頼の印の付いたコメントより前にも後にも付きうる。1 件の依頼に 1 回まで）。
   OthOn が偽（既定）なら起きない。cfg で OthOn <- OthOnTrue と置き換えた本体 cf_og と到達の確かめが、別の依頼の印のコメントがある実行を検査する *)
OthOn == FALSE
OthOnTrue == TRUE
Oth(r) ==
  /\OthOn
  /\~oth[r]
  /\st[r] \in { WROTE, WORK }
  /\\E w \in Msgs : (w # r) /\(Issue(w) = Issue(r)) /\(ask[w] >= 1)
  /\oth' = [oth EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, run, evt, cm, renoted, lost, strays, fake, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 作業が終わり、終わりの知らせ（成功・取り消しか時間切れ・それ以外）が出る *)
EndRun(r) ==
  /\run[r] = RUNNING
  /\run' = [run EXCEPT ![r] = ENDED]
  /\\E k \in Kinds : evt' = [evt EXCEPT ![r] = k]
  /\UNCHANGED <<st, cm, renoted, lost, strays, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 同じ知らせの送り直しか、利用者が GitHub の画面で終わった workflow をやり直す（1 回まで。G2・G3・G5「呼ぶ側の分岐」） *)
Renotice(r) ==
  /\run[r] = ENDED
  /\evt[r] = NONE
  /\~renoted[r]
  /\renoted' = [renoted EXCEPT ![r] = TRUE]
  /\\E k \in Kinds : evt' = [evt EXCEPT ![r] = k]
  /\\E c \in { cm[r], TRUE } : cm' = [cm EXCEPT ![r] = c]
  /\UNCHANGED <<st, run, lost, strays, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 知らせが 1 つ失われる（1 回まで） *)
Lose(r) ==
  /\evt[r] # NONE
  /\lost < 1
  /\lost' = lost + 1
  /\evt' = [evt EXCEPT ![r] = NONE]
  /\UNCHANGED <<st, run, cm, renoted, strays, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost>>

(* 受付が、結果のコメントを読んで、あるとみなすか。作業が書いた、その依頼の印の付いたコメントだけを結果のコメントにする（cloud.md:66-68・G3-19・G3-21）。
   cfg で FakeCounts <- FakeCountsOn と置き換えた形（第三者が印を付けたコメントも結果のコメントにする）と、
   OthCounts <- OthCountsOn と置き換えた形（作業が付けた、同じ課題の別の依頼の印のコメントも結果のコメントにする）を陽性対照にする *)
FakeCounts == FALSE
FakeCountsOn == TRUE
OthCounts == FALSE
OthCountsOn == TRUE
Seen(r) == cm[r] \/(FakeCounts /\fake[r]) \/(OthCounts /\oth[r])

(* 受付が終わりの知らせを受ける。作業中の依頼だけを進め、終わりの状態の依頼には何もしない（G2・G3・G5。見回りが待つ時間を過ぎた依頼を失敗にした後に届いた知らせも、何もしない。cloud.md:261）。
   成功なら、その時点の課題のコメントを読み、印の付いた結果のコメントがあれば結果を返す（Q-S-020）。
   知らせで依頼を終わらせたら、スレッドへ終わりの返信を 1 回書く（endN）。
   cfg で EndSt を置き換えた形（種類と終わりの状態の対応を壊す）を陽性対照にする *)
EndSt(k, c) == CASE k = KOK -> (IF c THEN DONE ELSE FAIL)
                 [] k = KCANCEL -> (IF CancelCut THEN CUT ELSE FAIL)
                 [] OTHER -> FAIL
HandleEnd(r) ==
  /\evt[r] # NONE
  /\evt' = [evt EXCEPT ![r] = NONE]
  /\IF (st[r] = WORK) \/((~GuardTerminal) /\(st[r] \in { DONE, CUT, FAIL }))
    THEN /\st' = [st EXCEPT ![r] = EndSt(evt[r], Seen(r))]
         /\endBy' = [endBy EXCEPT ![r] = evt[r]]
         /\cmSeen' = [cmSeen EXCEPT ![r] = cm[r]]
         /\endN' = [endN EXCEPT ![r] = @ + 1]
         /\why' = [why EXCEPT ![r] = IF EndSt(evt[r], Seen(r)) = FAIL THEN OTHERR ELSE why[r]]
    ELSE UNCHANGED <<st, endBy, cmSeen, endN, why>>
  /\UNCHANGED <<run, cm, renoted, lost, strays, fake, oth, ask, halted, waited, dup, issueN, comN, busyAt, hit>>

(* 作業を頼むコメントで起動した実行でない実行の終わりの知らせが届く（1 回まで。G2「エラー」・G2-7・G2-11）。
   StrayIgnore なら何もしない。偽なら作業中の依頼の知らせと取り違える *)
Stray(i) ==
  /\strays < 1
  /\strays' = strays + 1
  /\IF StrayIgnore
    THEN UNCHANGED <<evt, hit>>
    ELSE \E m \in Msgs : /\Issue(m) = i
                         /\st[m] = WORK
                         /\evt[m] = NONE
                         /\(\E k \in Kinds : evt' = [evt EXCEPT ![m] = k])
                         /\hit' = [hit EXCEPT ![m] = TRUE]
  /\UNCHANGED <<st, run, cm, renoted, lost, fake, oth, ask, halted, waited, why, dup, issueN, comN, busyAt, endBy, cmSeen, endN>>

(* 待つ時間（60 分）を過ぎる。受け付けた・課題に書いたで止まった依頼と、workflow が動いていない作業中の依頼だけに起きる
   （待つ時間は雛形の上限 30 分より長い。cloud.md:52-56・G2「測る値」）。
   待つ時間を過ぎた後・見回りの前に届く知らせの順も、この歩と見回りの歩が別なのでモデルに含む（その順だけを確かめるテストは範囲の外。scope.md:78） *)
Expire(r) ==
  /\~waited[r]
  /\(((st[r] \in { ACC, WROTE }) /\halted[r]) \/((st[r] = WORK) /\(run[r] \in { RNONE, NOSTART, ENDED })))
  /\waited' = [waited EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, gh, ask, halted, why, dup, issueN, comN, busyAt, ghost>>

(* 見回りが、待つ時間を過ぎた依頼を失敗にする（決定表 14・16 行目）。
   cfg で PatrolDue <- PatrolAnytime と置き換えた形（待つ時間を過ぎる前にも失敗にする）を陽性対照にする *)
PatrolDue(r) == waited[r]
PatrolAnytime(r) == TRUE
Patrol(r) ==
  /\PatrolOn
  /\PatrolDue(r)
  /\st[r] \in Active
  /\st' = [st EXCEPT ![r] = FAIL]
  /\why' = [why EXCEPT ![r] = OTHERR]
  /\endBy' = [endBy EXCEPT ![r] = PATROL]
  /\endN' = [endN EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<gh, ask, halted, waited, dup, issueN, comN, busyAt, hit, cmSeen>>

Quiet ==
  /\\A m \in Msgs : (st[m] \in Ends \union { NONE }) /\(evt[m] = NONE) /\(run[m] \notin { QUEUED, RUNNING })
  /\UNCHANGED vars

Step(r) == Deliver(r) \/Redeliver(r) \/Write(r) \/Start(r) \/BeginRun(r) \/PostC(r) \/EndRun(r)
           \/Renotice(r) \/Lose(r) \/HandleEnd(r) \/Expire(r) \/Patrol(r) \/Fake(r) \/Oth(r)
Next == Quiet \/(\E r \in Msgs : Step(r)) \/(\E i \in Iss : Stray(i))

Fair == \A r \in Msgs : WF_vars(Write(r)) /\WF_vars(Start(r)) /\WF_vars(BeginRun(r)) /\WF_vars(EndRun(r))
                        /\WF_vars(HandleEnd(r)) /\WF_vars(Expire(r)) /\WF_vars(Patrol(r))
Spec == Init /\[][Next]_vars /\Fair

TypeOK == (st \in [Msgs -> { NONE } \union Active \union Ends]) /\(ask \in [Msgs -> 0..2]) /\(cmSeen \in [Msgs -> BOOLEAN]) /\(endN \in [Msgs -> 0..3])
          /\(fake \in [Msgs -> BOOLEAN]) /\(oth \in [Msgs -> BOOLEAN])

(* P-3・cloud.md:43・:47: 同じ課題で動いている（受け付けた・課題に書いた・作業中）依頼は 1 件以下 *)
OneActive == \A i \in Iss : Cardinality({ m \in Msgs : (Issue(m) = i) /\(st[m] \in Active) }) <= 1
(* 断るのは同じ課題に動いている依頼があるときだけ（cloud.md:44）、受け付けるのは無いときだけ（cloud.md:43） *)
RefuseJustified == \A m \in Msgs : (st[m] = REF) => (busyAt[m] = BUSYA)
AcceptJustified == \A m \in Msgs : (st[m] \in Active \union { DONE, CUT }) => (busyAt[m] = IDLE)
(* 課題・コメントは 1 件だけ（G1・G4「エラー」・cloud.md:122）、作業を頼むコメントは 1 回だけ（cloud.md:57）。
   IssueOnce は課題と続きの依頼のコメント（comN）、AskOnce は作業を頼むコメント（ask）を数える *)
IssueOnce == \A m \in Msgs : (issueN[m] <= 1) /\(comN[m] <= 1) /\((~New(m)) => (issueN[m] = 0))
AskOnce == \A m \in Msgs : ask[m] <= 1
(* RefNoWrite（cloud.md:44）: 断った依頼は、課題にコメントを付けない（新しい依頼は断らないので、課題も立てない） *)
RefNoWrite == \A m \in Msgs : (st[m] = REF) => ((issueN[m] = 0) /\(comN[m] = 0))
(* 知らせの種類と終わりの状態が両向きに合う（G2・G3・G5）。
   EndRight（G5・cloud.md:523）: 取り消し・時間切れの知らせで終わった依頼は打ち切った。打ち切ったで終わるのは取り消し・時間切れの知らせのときだけ *)
EndRight == \A m \in Msgs : ((endBy[m] = KCANCEL) => (st[m] = CUT)) /\((st[m] = CUT) => (endBy[m] = KCANCEL))
(* BadFails（G2・cloud.md:236）: 成功でも取り消しでも時間切れでもなく終わった作業の依頼は失敗した *)
BadFails == \A m \in Msgs : (endBy[m] = KBAD) => (st[m] = FAIL)
(* ResultReturned（G3・cloud.md:342）: 成功の知らせを受けた時点で結果のコメントがあれば結果を返した。結果を返したのは、成功の知らせで結果のコメントがあったときだけ *)
ResultReturned == \A m \in Msgs : (st[m] = DONE) <=> ((endBy[m] = KOK) /\cmSeen[m])
(* NoResultFails（G2・cloud.md:240）: 成功の知らせを受けた時点で結果のコメントが無ければ失敗した *)
NoResultFails == \A m \in Msgs : ((endBy[m] = KOK) /\(~cmSeen[m])) => (st[m] = FAIL)
(* WorkOnlyResult（cloud.md:66-68・G3-19・G3-21・Q-S-067・Q-D-102）: 結果を返した依頼は、終わりの知らせを受けた時点で、作業が書いた、その依頼自身の印の付いたコメントがあった。
   見る値 cmSeen は、知らせを受けた時点の cm の写しである。cm を立てるのは作業の歩 PostC だけで、第三者のコメント fake・別の依頼の印のコメント oth は立てない。
   受付が結果とみなす値 Seen は cm とは別で、cfg で FakeCounts か OthCounts を置き換えた陽性対照（cf_c_fake・cf_c_oth）では fake・oth も数える。
   その壊し方では cmSeen が偽のまま DONE になり、この性質が破れる。式の形は ResultReturned の片方向と同じで、この性質が別に効くのは、cmSeen を cm からだけ作る作りと、この 2 本の陽性対照による *)
WorkOnlyResult == \A m \in Msgs : (st[m] = DONE) => cmSeen[m]
(* ReplyOnce（G3・cloud.md:352。G5・cloud.md:533 も同じ）: GitHub が同じ知らせを送り直しても、利用者が workflow をやり直しても、
   スレッドには終わりの返信（結果・打ち切った・失敗）を 1 回だけ書く *)
ReplyOnce == \A m \in Msgs : endN[m] <= 1
(* PatrolOnTime（cloud.md:55-56・G2 の境界の細部）: 見回りが失敗にするのは、待つ時間を過ぎた依頼だけ *)
PatrolOnTime == \A m \in Msgs : (endBy[m] = PATROL) => waited[m]
(* 無関係な実行の知らせで依頼を終わらせない（G2「エラー」cloud.md:239・G2-7・G2-11） *)
NoStrayEnd == \A m \in Msgs : ~(hit[m] /\(st[m] \in Ends))
(* 終わりの状態から戻らない。例外は、課題か続きの依頼のコメントを作れずに失敗した発言の再送で受け付け直す 1 歩だけ（cloud.md:37・:126・:422）。
   受け付け直した発言は新しい依頼として、届いた時点で受け付けるか断るかを決める（受け付けた・断った）。
   見回りが失敗にした依頼の再送は、範囲の外の場面（scope.md:56・cloud.md:128・:423・Q-S-068）で、モデルが戻さない選び方をする——仕様の決まりではない（cloud.md:126 の括弧は、その発言を受け付け直す決まりから除く）。
   見回りが失敗にした後に届いた終わりの知らせで状態を変えないことも、この性質が見る（cloud.md:261・G2-6） *)
TerminalStable == [][\A m \in Msgs : (st[m] \in Ends) => ((st'[m] = st[m]) \/((st[m] = FAIL) /\(why[m] = ISSUE) /\(~dup[m]) /\dup'[m] /\(st'[m] \in { ACC, REF })))]_vars
(* P-3・cloud.md:46・Q-S-063・G1-32: 断った依頼は、同じ発言の送り直しが届いても、動いている依頼が終わっても、断ったまま動かない *)
RefStays == [][\A m \in Msgs : (st[m] = REF) => (st'[m] = REF)]_vars
(* cloud.md:42・決定表 8 行目: 新しい依頼は新しい課題なので、断られない *)
NewNeverRef == \A m \in Msgs : New(m) => (st[m] # REF)
Termination == \A m \in Msgs : (st[m] \in Active) ~> (st[m] \in Ends)
====
