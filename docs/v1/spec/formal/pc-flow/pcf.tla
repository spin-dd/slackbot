---- MODULE pcf ----
(* PC の形の依頼の状態の遷移（v1・周 9。Q-S-058 断る・Q-S-060 状態の遷移だけ）。周 12 の 1 回目で組み直した:
   RunOnce・ReplyOnce を定数で守らず、起動・返信の歩を状態の遷移に結んだ（Again・ReRead・RunDedup・ReplyDedup を外した）。
   「打ち切った」の返信の回数（CutOnce）・上限の前に打ち切らない（CutOnTime）・断った依頼は課題もコメントも書かない（RefNoWrite）を足し、
   TerminalStable の例外を失敗した発言の再送の歩だけに絞った。
   周 12 の 2 回目で足した: 上限までに付いた結果のコメントは、GitHub を読めるなら打ち切らずに返す（ResultNotCut。Cut が読めたかを選ぶ）・
   止まったときに返せなかった依頼には次の起動で返そうとする（CutOwed）・失敗の正しさ（LocalNoResultFails・CloudNoResultNotFail・StartFails・IssueFails）。
   周 13 の 1 回目で足した: 課題の側の「打ち切った」（スレッドの側と成否が別。cutIN・cutIDue・IssueIndep）の性質 CutIssueOnce・CutIssueOwed。
   周 13 の 2 回目で足した: 試みた回数（cutA・cutIA。届かなかった試みも数える幽霊）と、試みの回数の性質 CutTry・CutIssueTry
   （時間の上限の打ち切りは 1 回だけ試み、止まるときの打ち切りは届かなかったときだけ次の起動で 1 回試みる）。
   CutIssueOwed は、止まるときに課題へ書けなかった打ち切りを、次の起動で試みたことを見る形に直した（試みの回数 cutIA で見る）。
   性質の根拠の行を、周 13 の 1 回目のあとの request.md（fix1 の直しで行がずれた）に合わせ直した（動きは変えていない）。
   周 14 の 1 回目で足した: 終わりの状態の依頼に後から付いた結果のコメントはスレッドに返さない（NoReplyAfterEnd。request.md:84）。
   CutIssueOwed のコメントを定義に合わせ直し、止めようとした試みを状態の遷移に入れない理由を書き直した（動きは変えていない）。
   根拠: request.md「共通」の「依頼の状態」（30-73 行）・F1〜F5 の「状態遷移」・F5 の「エラー」「測る値」・決定表 3〜7・13・15 行目。
   状態: none 届いていない・acc 受け付けた・wrote 課題に書いた・run 対応中・done 結果を返した・cut 打ち切った・fail 失敗した・ref 断った・
   lost 課題を立てる前に bot が止まり拾わない（Q-S-003）。返す文の違いはモデルにしない（Q-S-060）。
   依頼 m1: c1 の新しい依頼 / m2: m1 の課題への続きの依頼（c1）/ m3: c1 の新しい依頼 / m4: c2（local）の新しい依頼。Msgs に入れたものだけ動く。
   書き方の注: 演算子の後ろに空白を置かない形（/\x）で書いている。意味は通常の書き方と同じ。 *)
EXTENDS Naturals, FiniteSets

CONSTANTS Msgs,
          ModeC1,        (* c1 の実行の方法 "local" か "cloud"（c2 は local） *)
          PendBusy,      (* TRUE: 受け付けた・課題に書いた の依頼も動いている依頼に数える（request.md:42-43） *)
          LiveBusy,      (* TRUE: local で止まっていない claude -p の実行を動いている依頼に数える（request.md:44・:62-65） *)
          CloudLiveBusy, (* TRUE: cloud で終わりの状態の後も動くセッションも数える（仕様は数えない。request.md:49・F5-10） *)
          GlobalBusy,    (* TRUE: 別のチャンネルの依頼も数える（仕様は数えない。F5「境界値」request.md:602） *)
          ReacceptCheck, (* TRUE: 課題を作れずに失敗した発言の再送を受け付け直すとき、届いた時点でもう一度断るかを決める（request.md:183・:40） *)
          Dedup,         (* TRUE: 同じ発言の再送では課題・コメントを足さない（request.md:179-183） *)
          LateResult,    (* TRUE: 上限の後に付いた結果のコメントでも結果を返す（仕様は返さない。F5「測る値」・F3 request.md:413） *)
          FairCut        (* TRUE: 上限を過ぎた対応中の依頼はいずれ打ち切る（公平性） *)

NONE == "none"
ACC == "acc"
WROTE == "wrote"
RUN == "run"
DONE == "done"
CUT == "cut"
FAIL == "fail"
REF == "ref"
LOST == "lost"
IDLE == "idle"
BUSYA == "active"
BUSYL == "live"
UNDEC == "-"
ISSUE == "issue"
OTHERR == "other"
LIMREAD == "limread"
LIMUNREAD == "limunread"
STOPC == "stopc"
STOPT == "stopt"
EVSTART == "start"
EVNORES == "nores"
M1 == "m1"
M2 == "m2"
M3 == "m3"
M4 == "m4"
SetM123 == { M1, M2, M3 }
SetM134 == { M1, M3, M4 }
SetM14 == { M1, M4 }

Chan(m)   == IF m = M4 THEN "c2" ELSE "c1"
Chs       == { Chan(m) : m \in Msgs }
Parent(m) == IF m = M2 THEN M1 ELSE m
Local(c)  == IF c = "c1" THEN ModeC1 = "local" ELSE TRUE
Active    == { ACC, WROTE, RUN }
Ends      == { DONE, CUT, FAIL, REF, LOST }

VARIABLES st, live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, runN, replyN, cutN, cutDue, cutKind, ev, cutIN, cutIDue, cutA, cutIA
vars == <<st, live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, runN, replyN, cutN, cutDue, cutKind, ev, cutIN, cutIDue, cutA, cutIA>>
cnt == <<runN, replyN, cutN, cutDue, cutKind, ev, cutIN, cutIDue, cutA, cutIA>>

(* live: その依頼の Claude Code の実行（local は claude -p、cloud はセッション）が動いている。
   posted: 課題にその依頼の印の付いた結果のコメントがある。onTime: そのコメントは上限までに付いた。
   exp: 対応を頼んでから時間の上限を過ぎた。why: 失敗の理由（課題・コメントを作れなかった issue・ほか other）。
   dup: 同じ発言の再送が届いた（1 回まで）。busyAt: 幽霊。断るかを決めた時点のチャンネルの様子（仕様の意味で idle・active・live）。
   runN: Claude Code を起動した回数（幽霊）。replyN: 結果をスレッドに返した回数（幽霊）。
   cutN: 「打ち切った」をスレッドに書いた回数（幽霊。届かなかった返信は数えない）。
   cutA: 「打ち切った」をスレッドに書こうとした回数（幽霊。届かなかった試みも数える）。
   cutDue: bot が止まったとき返せず、次の起動で返す約束が残っている（幽霊）。
   cutIN: 「打ち切った」を課題に書いた回数（幽霊。書けなかったものは数えない）。
   cutIA: 「打ち切った」を課題に書こうとした回数（幽霊。書けなかった試みも数える）。
   cutIDue: bot が止まったとき課題に書けず、次の起動で書く約束が残っている（幽霊）。
   cutKind: 打ち切った理由（幽霊）。limread: 上限で打ち切った（GitHub を読めたか、読んで探す上限までの結果のコメントが無かった）。
   limunread: 上限までに付いた結果のコメントがあるのに、GitHub を読めずに打ち切った。
   stopc: bot が止まるときに打ち切った。stopt: そのうち、次の起動で返そうとした（返せたかは cutN）。
   ev: 実行の起動と終わりで起きたこと（幽霊）。start: Claude Code を起動できなかった。nores: 実行が結果のコメントを付けずに終わった。 *)
Init == /\st = [m \in Msgs |-> NONE]
        /\live = [m \in Msgs |-> FALSE]
        /\posted = [m \in Msgs |-> FALSE]
        /\onTime = [m \in Msgs |-> FALSE]
        /\exp = [m \in Msgs |-> FALSE]
        /\why = [m \in Msgs |-> UNDEC]
        /\dup = [m \in Msgs |-> FALSE]
        /\issueN = [m \in Msgs |-> 0]
        /\comN = [m \in Msgs |-> 0]
        /\busyAt = [m \in Msgs |-> UNDEC]
        /\up = TRUE
        /\stops = 0
        /\runN = [m \in Msgs |-> 0]
        /\replyN = [m \in Msgs |-> 0]
        /\cutN = [m \in Msgs |-> 0]
        /\cutDue = [m \in Msgs |-> FALSE]
        /\cutKind = [m \in Msgs |-> UNDEC]
        /\ev = [m \in Msgs |-> UNDEC]
        /\cutIN = [m \in Msgs |-> 0]
        /\cutIDue = [m \in Msgs |-> FALSE]
        /\cutA = [m \in Msgs |-> 0]
        /\cutIA = [m \in Msgs |-> 0]

(* 課題への「打ち切った」の書き込みの成否が、スレッドへの返信の成否と別か（request.md:575-577・:70-72・F5-26。課題に書けなくてもスレッドには書き、
   スレッドへの返信が届かなくても課題には書く）。IssueIndep が偽なら課題の成否はスレッドと同じ 1 つの選択で決め（cutIN は cutN と同じ値を取り、状態の数は増えない）、
   真（IssueIndepOn）なら別々に選ぶ。cfg で IssueIndep <- IssueIndepOn と置き換えた本体 pcf_iss と到達の確かめが、課題の側の性質を別の成否で検査する *)
IssueIndep == FALSE
IssueIndepOn == TRUE
IssueSentB(s) == IF IssueIndep THEN BOOLEAN ELSE { s }
IssueSentS(S) == IF IssueIndep THEN SUBSET Msgs ELSE { S }

(* 仕様の意味での「動いている依頼」（request.md:42-44・:49）。r 自身は除く *)
SemActive(c, r) == \E w \in Msgs : (w # r) /\(Chan(w) = c) /\(st[w] \in Active)
SemLive(c, r)   == Local(c) /\(\E w \in Msgs : (w # r) /\(Chan(w) = c) /\live[w])
Reason(c, r)    == IF SemActive(c, r) THEN BUSYA ELSE IF SemLive(c, r) THEN BUSYL ELSE IDLE

(* bot が使う判定（定数で仕様から外した形を陽性対照にする） *)
InC(w, c) == GlobalBusy \/(Chan(w) = c)
BusyRun(c, r)  == \E w \in Msgs : (w # r) /\InC(w, c) /\(st[w] = RUN)
BusyPend(c, r) == PendBusy /\(\E w \in Msgs : (w # r) /\InC(w, c) /\(st[w] \in { ACC, WROTE }))
BusyLive(c, r) == LiveBusy /\Local(c) /\(\E w \in Msgs : (w # r) /\(Chan(w) = c) /\live[w])
BusyCl(c, r)   == CloudLiveBusy /\(~Local(c)) /\(\E w \in Msgs : (w # r) /\(Chan(w) = c) /\live[w])
Busy(c, r) == BusyRun(c, r) \/BusyPend(c, r) \/BusyLive(c, r) \/BusyCl(c, r)

(* 届いた時点で、受け付けるか断るかを決める（request.md:40-48・F5「呼ぶ側の分岐」） *)
Decide(r) ==
  /\st' = [st EXCEPT ![r] = IF Busy(Chan(r), r) THEN REF ELSE ACC]
  /\busyAt' = [busyAt EXCEPT ![r] = Reason(Chan(r), r)]

AddIssue(r) == IF Parent(r) = r
               THEN (issueN' = [issueN EXCEPT ![r] = @ + 1]) /\(comN' = comN)
               ELSE (comN' = [comN EXCEPT ![r] = @ + 1]) /\(issueN' = issueN)

(* 届いた時点で課題・コメントに書くか。仕様は、断る依頼には書かない（request.md:45）。
   cfg で DeliverWrites <- DeliverWritesBad と置き換えた形（断る依頼にも書く）を陽性対照にする *)
DeliverWrites(r) == UNCHANGED <<issueN, comN>>
DeliverWritesBad(r) == IF Busy(Chan(r), r) THEN AddIssue(r) ELSE UNCHANGED <<issueN, comN>>

(* 発言が bot に届く。続きの依頼は、親の課題があるときだけ依頼になる
   （無ければ「課題の無いスレッド」で依頼の状態を持たない。request.md:195-199） *)
Deliver(r) ==
  /\up
  /\st[r] = NONE
  /\(Parent(r) = r \/((issueN[Parent(r)] >= 1) /\(st[Parent(r)] # ACC)))
  /\Decide(r)
  /\DeliverWrites(r)
  /\UNCHANGED <<live, posted, onTime, exp, why, dup, up, stops, cnt>>

(* 課題を作れずに失敗した発言の再送を、新しい依頼として受け付け直す *)
Reaccept(r) ==
  /\IF ReacceptCheck
    THEN Decide(r)
    ELSE (st' = [st EXCEPT ![r] = ACC]) /\(busyAt' = [busyAt EXCEPT ![r] = Reason(Chan(r), r)])
  /\why' = [why EXCEPT ![r] = UNDEC]
  /\UNCHANGED <<issueN, comN>>
(* それ以外の再送は捨てる（Dedup が偽なら課題・コメントを足してしまう） *)
DropDup(r) ==
  /\IF (~Dedup) /\(st[r] \in { WROTE, RUN, DONE, CUT, FAIL }) THEN AddIssue(r) ELSE UNCHANGED <<issueN, comN>>
  /\UNCHANGED <<st, why, busyAt>>

(* Q-S-063（request.md:47）: 断った発言の印（チャンネルの ID と発言の時刻）は覚え、Slack が送り直した同じ発言を受け付け直さない。
   cfg で RefRemember <- NoRemember と置き換えた形（印を覚えず、送り直しが届いた時点で決め直す）を陽性対照にする *)
RefRemember == TRUE
NoRemember == FALSE

(* 再送を受け付け直す依頼: 課題を作れずに失敗した発言だけ（request.md:183。コメントを付けた後に対応を頼む段で失敗した発言は含まない。:492・F4-17）。
   cfg で ReacceptNeeds <- ReacceptAnyFail（失敗した発言ならどれも）・ReacceptDone（結果を返した発言も）と置き換えた形を陽性対照にする *)
ReacceptNeeds(r) == (st[r] = FAIL) /\(why[r] = ISSUE)
ReacceptAnyFail(r) == st[r] = FAIL
ReacceptDone(r) == st[r] = DONE

(* Slack の再送（1 回まで）。課題・コメントを作れずに失敗した発言は新しい依頼として受け付け直す（request.md:183・:492） *)
Redeliver(r) ==
  /\up
  /\st[r] # NONE
  /\~dup[r]
  /\dup' = [dup EXCEPT ![r] = TRUE]
  /\IF ReacceptNeeds(r) \/((~RefRemember) /\(st[r] = REF)) THEN Reaccept(r) ELSE DropDup(r)
  /\UNCHANGED <<live, posted, onTime, exp, up, stops, cnt>>

(* 課題を立てる（続きの依頼は課題にコメントを付ける）か、作れずに失敗する（F1・F4「エラー」）。
   作れなければ Claude Code に頼まず依頼は失敗する（request.md:170・:489）。
   失敗の文を課題へ書くか（続きの依頼では課題に書かない。request.md:137・:491・Q-D-050）は、返す文の宛先で依頼の状態を変えないので、モデルにしない（置いた前提）。
   cfg で IssueFailSt <- IssueFailStWrote と置き換えた形（作れなかったのに課題に書いたことにして進める）を陽性対照にする *)
IssueFailSt == FAIL
IssueFailStWrote == WROTE
WriteOk(r)  == (st' = [st EXCEPT ![r] = WROTE]) /\AddIssue(r) /\(why' = why)
WriteBad(r) == (st' = [st EXCEPT ![r] = IssueFailSt]) /\(why' = [why EXCEPT ![r] = ISSUE]) /\UNCHANGED <<issueN, comN>>
Write(r) ==
  /\up
  /\st[r] = ACC
  /\(WriteOk(r) \/WriteBad(r))
  /\UNCHANGED <<live, posted, onTime, exp, dup, busyAt, up, stops, cnt>>

(* Claude Code に対応を頼む（F2）。起動できなければ失敗する（request.md:301-303）。起動した回数を数える。
   起動は「課題に書いた」から「対応中」への 1 つの遷移だけで起き、「対応中」から先へは戻らない（F2-7・request.md:326）。
   cfg で StartFailSt <- StartFailStRun と置き換えた形（起動できなかったのに対応中に進める）を陽性対照にする *)
StartFailSt == FAIL
StartFailStRun == RUN
StartOk(r)  == (st' = [st EXCEPT ![r] = RUN]) /\(live' = [live EXCEPT ![r] = TRUE]) /\(why' = why) /\(runN' = [runN EXCEPT ![r] = @ + 1]) /\(ev' = ev)
StartBad(r) == (st' = [st EXCEPT ![r] = StartFailSt]) /\(live' = live) /\(why' = [why EXCEPT ![r] = OTHERR]) /\(runN' = runN) /\(ev' = [ev EXCEPT ![r] = EVSTART])
Start(r) ==
  /\up
  /\st[r] = WROTE
  /\(StartOk(r) \/StartBad(r))
  /\UNCHANGED <<posted, onTime, exp, dup, issueN, comN, busyAt, up, stops, replyN, cutN, cutDue, cutKind, cutIN, cutIDue, cutA, cutIA>>

(* 実行が結果のコメントを付ける（1 回）。付いた後も実行は止まるまで動く（F5-14） *)
Post(r) ==
  /\live[r]
  /\~posted[r]
  /\posted' = [posted EXCEPT ![r] = TRUE]
  /\onTime' = [onTime EXCEPT ![r] = (~exp[r]) /\(st[r] = RUN)]
  /\UNCHANGED <<st, live, exp, why, dup, issueN, comN, busyAt, up, stops, cnt>>

(* 実行が結果のコメントを付けずに終わる。local は失敗、cloud は bot が知れず上限を待つ（F2「エラー」request.md:304-307・F2-5・F2-8。
   local で claude -p が 0 以外で終わり結果のコメントの有無も分からないときの失敗（:308・Q-D-010）も、同じ local の失敗に入る）。
   cfg で NoResultFailsHere <- NoResultFailsNever（local でも失敗にしない）・NoResultFailsAlways（cloud でも失敗にする）と置き換えた形を陽性対照にする *)
NoResultFailsHere(r) == Local(Chan(r))
NoResultFailsNever(r) == FALSE
NoResultFailsAlways(r) == TRUE
NoResult(r) ==
  /\live[r]
  /\~posted[r]
  /\st[r] = RUN
  /\live' = [live EXCEPT ![r] = FALSE]
  /\IF NoResultFailsHere(r)
    THEN (st' = [st EXCEPT ![r] = FAIL]) /\(why' = [why EXCEPT ![r] = OTHERR])
    ELSE UNCHANGED <<st, why>>
  /\ev' = [ev EXCEPT ![r] = EVNORES]
  /\UNCHANGED <<posted, onTime, exp, dup, issueN, comN, busyAt, up, stops, runN, replyN, cutN, cutDue, cutKind, cutIN, cutIDue, cutA, cutIA>>

(* 時間の上限を過ぎる（対応中の依頼と、結果を返した後も動く local の実行。F5・決定表 15 行目） *)
Expire(r) ==
  /\~exp[r]
  /\((st[r] = RUN) \/(Local(Chan(r)) /\live[r] /\(st[r] = DONE)))
  /\exp' = [exp EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, live, posted, onTime, why, dup, issueN, comN, busyAt, up, stops, cnt>>

(* 動いている bot だけが状態を進める。cfg で Alive <- AliveAlways と置き換えた形（止まっている間にも結果を返す）を陽性対照にする *)
Alive == up
AliveAlways == TRUE

(* 結果を返す: 上限までに付いた結果のコメントを見つけた（F3・F5「測る値」）。返した回数を数える。
   見つけたのが上限の後でもよい（request.md:413・:630・F5-11・F5-13）。
   結果のコメントを後からもう 1 度見つけても（F3-5）、依頼がもう「対応中」でなければ返さない。
   cfg で ReplyAgain <- ReplyAgainAlways と置き換えた形（結果を返した依頼にも、見つけるたびに返す。ReplyOnce が見る）と、
   ReplyAgain <- ReplyAgainCut と置き換えた形（打ち切った依頼に後から付いた結果のコメントも返す。request.md:84・F5-18。NoReplyAfterEnd が見る）を陽性対照にする *)
ReplyAgain(s) == FALSE
ReplyAgainAlways(s) == s = DONE
ReplyAgainCut(s) == s = CUT
Result(r) ==
  /\Alive
  /\posted[r]
  /\IF st[r] = RUN
    THEN /\(onTime[r] \/LateResult)
         /\st' = [st EXCEPT ![r] = DONE]
         /\replyN' = [replyN EXCEPT ![r] = @ + 1]
    ELSE /\ReplyAgain(st[r])
         /\st' = st
         /\replyN' = [replyN EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, runN, cutN, cutDue, cutKind, ev, cutIN, cutIDue, cutA, cutIA>>

(* 打ち切る: 上限を過ぎた。上限を過ぎたと気づいたら課題のコメントを読み、上限までに付いた結果のコメントがあれば、
   GitHub を読めるときは打ち切らずに結果を返す。読めなければ、読めるまで待たずに打ち切る（request.md:630-631・Q-S-056・F5-22・F5-23）。
   読めたかは rd で選ぶ。上限までに付いた結果のコメントがあるのに読めずに打ち切ったときだけ、cutKind を limunread にする
   （結果のコメントが無ければ、読めたかは打ち切るかどうかを変えないので、limread にまとめる）。
   local は実行を止めようとし、止められないこともある。cloud のセッションは止めない（F5「エラー」・Q-S-038）。
   「打ち切った」をスレッドと課題の両方に書く（request.md:568・:70）。書けたかは別々に選ぶ（IssueIndep が真のとき。偽ならスレッドと同じ）。
   書けなくても、届かなかった返信・書けなかった課題は送り直さない（request.md:129-130・Q-S-066）。試みは 1 回だけで、cutA・cutIA を 1 増やす（届いたかに依らない）。
   cfg で CutGuard <- CutAnytime（上限を過ぎる前にも打ち切る）・CutOk <- CutOkBad（読めても、上限までに付いた結果のコメントがあっても打ち切る）と置き換えた形を陽性対照にする *)
CutGuard(r) == exp[r]
CutAnytime(r) == TRUE
CutOk(r, rd) == rd => ~(posted[r] /\onTime[r])
CutOkBad(r, rd) == TRUE
Cut(r) ==
  /\up
  /\st[r] = RUN
  /\CutGuard(r)
  /\\E rd \in BOOLEAN : CutOk(r, rd) /\(cutKind' = [cutKind EXCEPT ![r] = IF rd \/(~(posted[r] /\onTime[r])) THEN LIMREAD ELSE LIMUNREAD])
  /\st' = [st EXCEPT ![r] = CUT]
  /\IF Local(Chan(r))
    THEN (live' = [live EXCEPT ![r] = FALSE]) \/(live' = live)
    ELSE live' = live
  /\\E Sent \in BOOLEAN : \E SentI \in IssueSentB(Sent) :
       /\cutN' = [cutN EXCEPT ![r] = IF Sent THEN @ + 1 ELSE @]
       /\cutIN' = [cutIN EXCEPT ![r] = IF SentI THEN @ + 1 ELSE @]
  /\cutA' = [cutA EXCEPT ![r] = @ + 1]
  /\cutIA' = [cutIA EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, runN, replyN, cutDue, cutIDue, ev>>

(* 結果を返した後も動く local の実行を、上限を過ぎた時点で止める（止められなければこの 1 歩は起きない。request.md:594・決定表 15 行目）。
   止めようとした試みは状態の遷移に入れず、モデルは状態の遷移だけを見る（Q-S-060）。試みはテスト F5-16・F5-17・F7-10・F7-19 で見る（置いた前提の「モデルの外」） *)
Reap(r) ==
  /\up
  /\Local(Chan(r))
  /\st[r] = DONE
  /\live[r]
  /\exp[r]
  /\live' = [live EXCEPT ![r] = FALSE]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, cnt>>

(* 終わりの状態の依頼の実行が、自分で止まる（利用者が止めるのを含む） *)
Die(r) ==
  /\live[r]
  /\st[r] \in Ends
  /\live' = [live EXCEPT ![r] = FALSE]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, cnt>>

(* bot が止まる（1 回まで）。課題に書いた・対応中は打ち切った、受け付けたは拾わない（request.md:51・:215）。
   課題を作っている途中の受け付けたは 10 秒まで課題が立つのを待つ（:53-56・Q-D-090）——待つ間に課題が立てば課題に書いたに進んで打ち切るので、
   「課題に書いた」にする歩（Write）が Stop の前に起きる実行順で表し、Stop の歩そのものは受け付けたを拾わない。
   local の実行は止めようとし、異常終了では残りうる（request.md:59-65）。止めようとした試みは状態の遷移に入れず（Q-S-060）、テスト F5-16・F5-17・F7-10・F7-19 で見る（置いた前提の「モデルの外」）。
   止まるときにスレッドへ返せた依頼にはそのとき「打ち切った」を返し、返せなかった依頼は次の起動で返す（request.md:68-69）。試みは cutA を 1 増やす（届いたかに依らない）。
   課題にも同じ時点で「打ち切った」を書き、書けなかった依頼は次の起動で書く（:70-71）。書けたかはスレッドと別に選ぶ（IssueIndep が真のとき）。試みは cutIA を 1 増やす。
   cfg で StopSt を置き換えた形（止まるときの結果を壊す）・StopClears <- StopClearsNo（返せた・書けた依頼も次の起動で返す・書く約束を残す）・
   IssueDue <- IssueDueNone（課題に書けなかった依頼にも、次の起動で書く約束を残さない。request.md:71）を陽性対照にする *)
StopSt(s) == CASE s = ACC -> LOST [] s \in { WROTE, RUN } -> CUT [] OTHER -> s
StopClears == TRUE
StopClearsNo == FALSE
IssueDue(m, S) == ~(StopClears /\(m \in S))
IssueDueNone(m, S) == FALSE
Stop ==
  /\up
  /\stops < 1
  /\up' = FALSE
  /\stops' = stops + 1
  /\st' = [m \in Msgs |-> StopSt(st[m])]
  /\\E Left \in SUBSET Msgs : live' = [m \in Msgs |-> IF Local(Chan(m)) /\(m \notin Left) THEN FALSE ELSE live[m]]
  /\\E Sent \in SUBSET Msgs : \E SentI \in IssueSentS(Sent) :
       /\cutN' = [m \in Msgs |-> IF (st[m] # CUT) /\(StopSt(st[m]) = CUT) /\(m \in Sent) THEN cutN[m] + 1 ELSE cutN[m]]
       /\cutDue' = [m \in Msgs |-> (st[m] # CUT) /\(StopSt(st[m]) = CUT) /\(~(StopClears /\(m \in Sent)))]
       /\cutIN' = [m \in Msgs |-> IF (st[m] # CUT) /\(StopSt(st[m]) = CUT) /\(m \in SentI) THEN cutIN[m] + 1 ELSE cutIN[m]]
       /\cutIDue' = [m \in Msgs |-> (st[m] # CUT) /\(StopSt(st[m]) = CUT) /\IssueDue(m, SentI)]
  /\cutA' = [m \in Msgs |-> IF (st[m] # CUT) /\(StopSt(st[m]) = CUT) THEN cutA[m] + 1 ELSE cutA[m]]
  /\cutIA' = [m \in Msgs |-> IF (st[m] # CUT) /\(StopSt(st[m]) = CUT) THEN cutIA[m] + 1 ELSE cutIA[m]]
  /\cutKind' = [m \in Msgs |-> IF (st[m] # CUT) /\(StopSt(st[m]) = CUT) THEN STOPC ELSE cutKind[m]]
  /\UNCHANGED <<posted, onTime, exp, why, dup, issueN, comN, busyAt, runN, replyN, ev>>

(* bot を起動し直す。残った local の実行を止めようとし、止められないこともある（request.md:63-65。止めようとした試みは状態の遷移に入れず、テストで見る。Q-S-060）。
   止まるときに返せなかった「打ち切った」を、次の起動で 1 度返そうとする（課題に書けなかった依頼も同じ）。返せなくても、もう書き直さない（request.md:69-72）。
   試みは cutA・cutIA を 1 増やす（届いたかに依らない）。cutKind は、止まるときに打ち切った依頼（stopc）だけを stopt にする（上限で打ち切った依頼の理由は変えない）。
   cfg で BootOwes <- BootOwesAllCut（打ち切った依頼を全部、起動し直しで返し直す。request.md:130）・
   BootOwes <- BootOwesNone（返せなかった依頼にも、次の起動で返そうとしない。request.md:69）・
   BootOwesI <- BootOwesIAllCut（課題の「打ち切った」を全部、起動し直しで書き直す。request.md:72・F5-25）・
   BootOwesI <- BootOwesINone（課題に書けなかった依頼にも、次の起動で書こうとしない。request.md:71）と置き換えた形を陽性対照にする *)
BootOwes(m) == cutDue[m]
BootOwesAllCut(m) == st[m] = CUT
BootOwesNone(m) == FALSE
BootOwesI(m) == cutIDue[m]
BootOwesIAllCut(m) == st[m] = CUT
BootOwesINone(m) == FALSE
Boot ==
  /\~up
  /\up' = TRUE
  /\\E Kill \in SUBSET Msgs : live' = [m \in Msgs |-> IF Local(Chan(m)) /\(m \in Kill) THEN FALSE ELSE live[m]]
  /\\E Sent \in SUBSET Msgs : \E SentI \in IssueSentS(Sent) :
       /\cutN' = [m \in Msgs |-> IF BootOwes(m) /\(m \in Sent) THEN cutN[m] + 1 ELSE cutN[m]]
       /\cutIN' = [m \in Msgs |-> IF BootOwesI(m) /\(m \in SentI) THEN cutIN[m] + 1 ELSE cutIN[m]]
  /\cutA' = [m \in Msgs |-> IF BootOwes(m) THEN cutA[m] + 1 ELSE cutA[m]]
  /\cutIA' = [m \in Msgs |-> IF BootOwesI(m) THEN cutIA[m] + 1 ELSE cutIA[m]]
  /\cutDue' = [m \in Msgs |-> FALSE]
  /\cutIDue' = [m \in Msgs |-> IF BootOwesI(m) THEN FALSE ELSE cutIDue[m]]
  /\cutKind' = [m \in Msgs |-> IF BootOwes(m) /\(cutKind[m] = STOPC) THEN STOPT ELSE cutKind[m]]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, stops, runN, replyN, ev>>

Quiet ==
  /\up
  /\\A m \in Msgs : (st[m] \in Ends \union { NONE }) /\(~live[m])
  /\UNCHANGED vars

Step(r) == Deliver(r) \/Redeliver(r) \/Write(r) \/Start(r) \/Post(r) \/NoResult(r)
           \/Expire(r) \/Result(r) \/Cut(r) \/Reap(r) \/Die(r)
Next == Quiet \/Stop \/Boot \/(\E r \in Msgs : Step(r))

Fair == WF_vars(Boot) /\(\A r \in Msgs : WF_vars(Write(r)) /\WF_vars(Start(r)) /\WF_vars(Expire(r))
                                          /\WF_vars(Die(r)) /\(FairCut => WF_vars(Cut(r))))
Spec == Init /\[][Next]_vars /\Fair

TypeOK == (st \in [Msgs -> { NONE } \union Active \union Ends]) /\(busyAt \in [Msgs -> { UNDEC, IDLE, BUSYA, BUSYL }])
          /\(runN \in [Msgs -> 0..2]) /\(replyN \in [Msgs -> 0..2]) /\(cutN \in [Msgs -> 0..2]) /\(cutDue \in [Msgs -> BOOLEAN])
          /\(cutIN \in [Msgs -> 0..2]) /\(cutIDue \in [Msgs -> BOOLEAN]) /\(cutA \in [Msgs -> 0..2]) /\(cutIA \in [Msgs -> 0..2])
          /\(cutKind \in [Msgs -> { UNDEC, LIMREAD, LIMUNREAD, STOPC, STOPT }]) /\(ev \in [Msgs -> { UNDEC, EVSTART, EVNORES }])

(* P-3・request.md:38・:42: 同じチャンネルで動いている（受け付けた・課題に書いた・対応中）依頼は 1 件以下（:38 は断る決まりから従う） *)
OneActive == \A c \in Chs : Cardinality({ m \in Msgs : (Chan(m) = c) /\(st[m] \in Active) }) <= 1
(* F5「呼ぶ側の分岐」の量が重なる: local のチャンネルで止まっていない実行は 1 件以下（request.md:44・:619） *)
LiveAtMostOne == \A c \in Chs : Local(c) => (Cardinality({ m \in Msgs : (Chan(m) = c) /\live[m] }) <= 1)
(* RefuseJustified（request.md:48）: 断るのは動いている依頼（止まっていない local の実行を含む）があるときだけ。先に届いた依頼が終わり、実行も止まったと確かめられれば断らない。
   AcceptJustified（request.md:40）: 動いている依頼があるあいだに届いた依頼は受け付けて進めない。受け付けて進んだ依頼は、届いた時点で同じチャンネルが空いていた *)
RefuseJustified == \A m \in Msgs : (st[m] = REF) => (busyAt[m] \in { BUSYA, BUSYL })
AcceptJustified == \A m \in Msgs : (st[m] \in Active \union { DONE, CUT, LOST }) => (busyAt[m] = IDLE)
(* 課題とコメントは 1 件だけ（request.md:179） *)
IssueOnce == \A m \in Msgs : (issueN[m] <= 1) /\(comN[m] <= 1) /\((Parent(m) # m) => (issueN[m] = 0))
(* RefNoWrite（request.md:45）: 断った依頼は、新しい依頼でも続きの依頼でも、課題を立てず・課題にコメントを付けない *)
RefNoWrite == \A m \in Msgs : (st[m] = REF) => ((issueN[m] = 0) /\(comN[m] = 0))
(* 上限の後に付いた結果のコメントは返さない（F3「呼ぶ側の分岐」request.md:413・F5「測る値」） *)
DoneOnTime == \A m \in Msgs : (st[m] = DONE) => onTime[m]
(* ResultNotCut（request.md:413・:630-631・F5-11・F5-13）: 上限までに付いた結果のコメントは、見つけたのが上限の後でも、GitHub を読めるなら打ち切らずに返す。
   読めて打ち切った依頼には、上限までに付いた結果のコメントが無い。読めなければ打ち切りうる（F5-22・F5-23） *)
ResultNotCut == \A m \in Msgs : (cutKind[m] = LIMREAD) => ~(posted[m] /\onTime[m])
(* F2「呼ぶ側の分岐」request.md:326・F2-7: 同じ依頼で Claude Code を 2 回起動しない *)
RunOnce == \A m \in Msgs : runN[m] <= 1
(* F3「呼ぶ側の分岐」request.md:416・F3-5: 同じ結果のコメントをスレッドに 2 回返さない *)
ReplyOnce == \A m \in Msgs : replyN[m] <= 1
(* F5「呼ぶ側の分岐」request.md:616: 打ち切りをスレッドに 2 回書かない（時間の上限で打ち切った依頼に起動し直しで返し直さない。request.md:130・F5-27。
   止まったときの返信も、返せた依頼には返し直さない。request.md:68-69・F7-5）。届いた回数で数える（試みの回数は CutTry） *)
CutOnce == \A m \in Msgs : cutN[m] <= 1
(* CutOwed（request.md:68-69・F7-5・F7-6・F7-8）: 止まるときに打ち切った依頼は、返せた依頼にはそのとき返し、返せなかった依頼には次の起動で返そうとする。
   起動し直した後に、止まるときに打ち切った依頼で、まだ返しておらず次の起動でも返そうとしていないものは無い。次の起動でも返せなければ、もう書き直さない（:72） *)
CutOwed == \A m \in Msgs : ((cutKind[m] = STOPC) /\up) => (cutN[m] = 1)
(* CutTry（request.md:129-130・:68-69・:72・F5-26・F5-27・F7-6・F7-7）: 「打ち切った」をスレッドに書こうとする回数。
   書こうとするのは、打ち切ったときの 1 回だけで、届かなくても送り直さない。2 回目は、止まるときの打ち切りが届かなかったときの、次の起動での 1 回だけ。
   時間の上限で打ち切って届かなかった依頼を起動し直しで試みることも、止まるときに返せた依頼を起動し直しで試みることも、起動し直しでもう 1 回試みることも許さない。
   2 回目の試みは、止まるときに打ち切って届かなかった依頼に、止まっている間から起動し直す歩でだけ起きる *)
CutTry == [][\A m \in Msgs : (cutA'[m] > cutA[m]) => ((cutA[m] = 0) \/((cutKind[m] = STOPC) /\(cutN[m] = 0) /\(~up) /\up'))]_vars
(* CutIssueOnce（request.md:70・:72・F5-25・F5-27）: 課題にも「打ち切った」を 2 回書かない。時間の上限で打ち切った依頼にも、止まるときに課題へ書けた依頼にも、
   起動し直しで書き直さない。書けた回数で数える（試みの回数は CutIssueTry） *)
CutIssueOnce == \A m \in Msgs : cutIN[m] <= 1
(* CutIssueTry（request.md:70・:71-72・F5-25・F5-27・F7-6・F7-7）: 課題に「打ち切った」を書こうとする回数。CutTry と同じ形で、課題の側を見る。
   2 回目の試みは、止まるときに打ち切って課題へ書けなかった依頼に、次の起動の 1 回だけ。上限で打ち切った依頼にも、書けた依頼にも、起動し直しで書き直さない *)
CutIssueTry == [][\A m \in Msgs : (cutIA'[m] > cutIA[m]) => ((cutIA[m] = 0) \/((cutKind[m] = STOPC) /\(cutIN[m] = 0) /\(~up) /\up'))]_vars
(* CutIssueOwed（request.md:71-72・F7-6・F7-7）: 止まるときに打ち切った依頼は、課題に書けたか、書けなければ次の起動で書こうとした。
   起動し直した後に、止まるときに打ち切った依頼で、課題に書けておらず（cutIN が 1 でなく）、次の起動での試みも無い（cutIA が 2 でない）ものは無い。
   見るのは、止まるときに約束を残さない作り（pcf_c_cutissuelost）と、次の起動で書かない作り（pcf_c_cutissueowed）である。約束を消し忘れて書き直す作りは CutIssueOnce・CutIssueTry が見る *)
CutIssueOwed == \A m \in Msgs : ((cutKind[m] \in { STOPC, STOPT }) /\up) => ((cutIN[m] = 1) \/(cutIA[m] = 2))
(* F2「エラー」request.md:304-305・F2-5: local では、結果のコメントを付けずに終わったと分かったら、すぐ失敗にする *)
LocalNoResultFails == \A m \in Msgs : ((ev[m] = EVNORES) /\Local(Chan(m))) => (st[m] = FAIL)
(* F2「エラー」request.md:306-307・F2-8: cloud では、`claude --cloud` のコマンドが終わっても失敗にしない（上限を待つ） *)
CloudNoResultNotFail == \A m \in Msgs : ((ev[m] = EVNORES) /\(~Local(Chan(m)))) => (st[m] # FAIL)
(* F2「エラー」request.md:301-303・F2-4: Claude Code を起動できなければ、起動せず失敗にする *)
StartFails == \A m \in Msgs : (ev[m] = EVSTART) => ((st[m] = FAIL) /\(runN[m] = 0))
(* F1・F4「エラー」request.md:170・:489: 課題（続きの依頼ではコメント）を作れなければ、Claude Code に頼まず失敗にする *)
IssueFails == \A m \in Msgs : (why[m] = ISSUE) => ((st[m] = FAIL) /\(runN[m] = 0) /\(issueN[m] = 0) /\(comN[m] = 0))
(* 終わりの状態から戻らない。例外は、課題を作れずに失敗した発言の再送で受け付け直す 1 歩だけ（request.md:32・:183）。
   受け付け直した発言は新しい依頼として、届いた時点で受け付けるか断るかを決める（受け付けた・断った） *)
TerminalStable == [][\A m \in Msgs : (st[m] \in Ends) => ((st'[m] = st[m]) \/((st[m] = FAIL) /\(why[m] = ISSUE) /\(~dup[m]) /\dup'[m] /\(st'[m] \in { ACC, REF })))]_vars
(* P-3・request.md:47・Q-S-063・F1-36: 断った依頼は、同じ発言の送り直しが届いても、動いている依頼が終わっても、断ったまま動かない *)
RefStays == [][\A m \in Msgs : (st[m] = REF) => (st'[m] = REF)]_vars
(* request.md:51-73・F7-5・F7-8・F7-9: bot が止まるとき、課題に書いた・対応中の依頼は打ち切った、受け付けた依頼は拾わない。終わりの状態の依頼は書き換えない（F5-25） *)
StopResult == [][(up /\(~up')) => (\A m \in Msgs : /\((st[m] \in { WROTE, RUN }) => (st'[m] = CUT))
                                                    /\((st[m] = ACC) => (st'[m] = LOST))
                                                    /\((st[m] \in Ends) => (st'[m] = st[m])))]_vars
(* request.md:73・F3「呼ぶ側の分岐」request.md:417: bot が止まっている間は依頼の状態が変わらない（止まっている間に付いた結果のコメントは返さない） *)
DownQuiet == [][(~up) => (st' = st)]_vars
(* F5「測る値」request.md:632: 上限を過ぎる前には打ち切らない（上限ちょうどは打ち切らない）。打ち切るのは上限を過ぎた後か、bot が止まるときだけ（request.md:51） *)
CutOnTime == [][\A m \in Msgs : ((st[m] # CUT) /\(st'[m] = CUT)) => (exp[m] \/(up /\(~up')))]_vars
(* 必ず終わる（request.md:35-36） *)
Termination == \A m \in Msgs : (st[m] \in Active) ~> (st[m] \in Ends)
(* NoReplyAfterEnd（request.md:84・:413・F3-6・F5-18）: 終わりの状態の依頼に後から付いた結果のコメントは、見つけてもスレッドに返さない。
   結果を返すのは対応中の依頼が結果を返したに進む 1 歩だけで、結果を返したことのある依頼は結果を返したの状態にいる（打ち切った・失敗した・断ったの依頼には返していない） *)
NoReplyAfterEnd == \A m \in Msgs : (replyN[m] >= 1) => (st[m] = DONE)
====
