---- MODULE pcf ----
(* PC の形の依頼の状態の遷移（v1・周 9。Q-S-058 断る・Q-S-060 状態の遷移だけ）。
   根拠: request.md「共通」の「依頼の状態」（32-67 行）・F1〜F5 の「状態遷移」・F5 の「エラー」「測る値」・決定表 3〜7・13・15 行目。
   状態: none 届いていない・acc 受け付けた・wrote 課題に書いた・run 対応中・done 結果を返した・cut 打ち切った・fail 失敗した・ref 断った・
   lost 課題を立てる前に bot が止まり拾わない（Q-S-003）。返す文の違いはモデルにしない（Q-S-060）。
   依頼 m1: c1 の新しい依頼 / m2: m1 の課題への続きの依頼（c1）/ m3: c1 の新しい依頼 / m4: c2（local）の新しい依頼。Msgs に入れたものだけ動く。
   書き方の注: 演算子の後ろに空白を置かない形（/\x）で書いている。意味は通常の書き方と同じ。 *)
EXTENDS Naturals, FiniteSets

CONSTANTS Msgs,
          ModeC1,        (* c1 の実行の方法 "local" か "cloud"（c2 は local） *)
          PendBusy,      (* TRUE: 受け付けた・課題に書いた の依頼も動いている依頼に数える（request.md:42-43） *)
          LiveBusy,      (* TRUE: local で止まっていない claude -p の実行を動いている依頼に数える（request.md:44・:59） *)
          CloudLiveBusy, (* TRUE: cloud で終わりの状態の後も動くセッションも数える（仕様は数えない。request.md:50・F5-10） *)
          GlobalBusy,    (* TRUE: 別のチャンネルの依頼も数える（仕様は数えない。F5「境界値」） *)
          ReacceptCheck, (* TRUE: 課題を作れずに失敗した発言の再送を受け付け直すとき、届いた時点でもう一度断るかを決める（request.md:171・:40） *)
          Dedup,         (* TRUE: 同じ発言の再送では課題・コメントを足さない（request.md:167-170） *)
          LateResult,    (* TRUE: 上限の後に付いた結果のコメントでも結果を返す（仕様は返さない。F5「測る値」） *)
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
M1 == "m1"
M2 == "m2"
M3 == "m3"
M4 == "m4"
SetM123 == { M1, M2, M3 }
SetM134 == { M1, M3, M4 }

Chan(m)   == IF m = M4 THEN "c2" ELSE "c1"
Chs       == { Chan(m) : m \in Msgs }
Parent(m) == IF m = M2 THEN M1 ELSE m
Local(c)  == IF c = "c1" THEN ModeC1 = "local" ELSE TRUE
Active    == { ACC, WROTE, RUN }
Ends      == { DONE, CUT, FAIL, REF, LOST }

VARIABLES st, live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops
vars == <<st, live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* live: その依頼の Claude Code の実行（local は claude -p、cloud はセッション）が動いている。
   posted: 課題にその依頼の印の付いた結果のコメントがある。onTime: そのコメントは上限までに付いた。
   exp: 対応を頼んでから時間の上限を過ぎた。why: 失敗の理由（課題・コメントを作れなかった issue・ほか other）。
   dup: 同じ発言の再送が届いた（1 回まで）。busyAt: 幽霊。断るかを決めた時点のチャンネルの様子（仕様の意味で idle・active・live）。 *)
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

(* 仕様の意味での「動いている依頼」（request.md:42-44・:50）。r 自身は除く *)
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

(* 届いた時点で、受け付けるか断るかを決める（request.md:40-49・F5「呼ぶ側の分岐」） *)
Decide(r) ==
  /\st' = [st EXCEPT ![r] = IF Busy(Chan(r), r) THEN REF ELSE ACC]
  /\busyAt' = [busyAt EXCEPT ![r] = Reason(Chan(r), r)]

(* 発言が bot に届く。続きの依頼は、親の課題があるときだけ依頼になる
   （無ければ「課題の無いスレッド」で依頼の状態を持たない。request.md:184-186） *)
Deliver(r) ==
  /\up
  /\st[r] = NONE
  /\(Parent(r) = r \/((issueN[Parent(r)] >= 1) /\(st[Parent(r)] # ACC)))
  /\Decide(r)
  /\UNCHANGED <<live, posted, onTime, exp, why, dup, issueN, comN, up, stops>>

AddIssue(r) == IF Parent(r) = r
               THEN (issueN' = [issueN EXCEPT ![r] = @ + 1]) /\(comN' = comN)
               ELSE (comN' = [comN EXCEPT ![r] = @ + 1]) /\(issueN' = issueN)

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

(* Slack の再送（1 回まで）。課題・コメントを作れずに失敗した発言は新しい依頼として受け付け直す（request.md:171・:471） *)
Redeliver(r) ==
  /\up
  /\st[r] # NONE
  /\~dup[r]
  /\dup' = [dup EXCEPT ![r] = TRUE]
  /\IF ((st[r] = FAIL) /\(why[r] = ISSUE)) \/((~RefRemember) /\(st[r] = REF)) THEN Reaccept(r) ELSE DropDup(r)
  /\UNCHANGED <<live, posted, onTime, exp, up, stops>>

(* 課題を立てる（続きの依頼は課題にコメントを付ける）か、作れずに失敗する（F1・F4「エラー」） *)
WriteOk(r)  == (st' = [st EXCEPT ![r] = WROTE]) /\AddIssue(r) /\(why' = why)
WriteBad(r) == (st' = [st EXCEPT ![r] = FAIL]) /\(why' = [why EXCEPT ![r] = ISSUE]) /\UNCHANGED <<issueN, comN>>
Write(r) ==
  /\up
  /\st[r] = ACC
  /\(WriteOk(r) \/WriteBad(r))
  /\UNCHANGED <<live, posted, onTime, exp, dup, busyAt, up, stops>>

(* Claude Code に対応を頼む（F2）。起動できなければ失敗する *)
StartOk(r)  == (st' = [st EXCEPT ![r] = RUN]) /\(live' = [live EXCEPT ![r] = TRUE]) /\(why' = why)
StartBad(r) == (st' = [st EXCEPT ![r] = FAIL]) /\(live' = live) /\(why' = [why EXCEPT ![r] = OTHERR])
Start(r) ==
  /\up
  /\st[r] = WROTE
  /\(StartOk(r) \/StartBad(r))
  /\UNCHANGED <<posted, onTime, exp, dup, issueN, comN, busyAt, up, stops>>

(* 実行が結果のコメントを付ける（1 回）。付いた後も実行は止まるまで動く（F5-14） *)
Post(r) ==
  /\live[r]
  /\~posted[r]
  /\posted' = [posted EXCEPT ![r] = TRUE]
  /\onTime' = [onTime EXCEPT ![r] = (~exp[r]) /\(st[r] = RUN)]
  /\UNCHANGED <<st, live, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* 実行が結果のコメントを付けずに終わる。local は失敗、cloud は bot が知れず上限を待つ（F2「エラー」） *)
NoResult(r) ==
  /\live[r]
  /\~posted[r]
  /\st[r] = RUN
  /\live' = [live EXCEPT ![r] = FALSE]
  /\IF Local(Chan(r))
    THEN (st' = [st EXCEPT ![r] = FAIL]) /\(why' = [why EXCEPT ![r] = OTHERR])
    ELSE UNCHANGED <<st, why>>
  /\UNCHANGED <<posted, onTime, exp, dup, issueN, comN, busyAt, up, stops>>

(* 時間の上限を過ぎる（対応中の依頼と、結果を返した後も動く local の実行。F5・決定表 15 行目） *)
Expire(r) ==
  /\~exp[r]
  /\((st[r] = RUN) \/(Local(Chan(r)) /\live[r] /\(st[r] = DONE)))
  /\exp' = [exp EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, live, posted, onTime, why, dup, issueN, comN, busyAt, up, stops>>

(* 結果を返す: 上限までに付いた結果のコメントを見つけた（F3・F5「測る値」） *)
Result(r) ==
  /\up
  /\st[r] = RUN
  /\posted[r]
  /\(onTime[r] \/LateResult)
  /\st' = [st EXCEPT ![r] = DONE]
  /\UNCHANGED <<live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* 打ち切る: 上限を過ぎた。上限までに結果が付いていても、GitHub を読めなければ打ち切りうる（Q-S-056）。
   local は実行を止めようとし、止められないこともある。cloud のセッションは止めない（F5「エラー」・Q-S-038） *)
Cut(r) ==
  /\up
  /\st[r] = RUN
  /\exp[r]
  /\st' = [st EXCEPT ![r] = CUT]
  /\IF Local(Chan(r))
    THEN (live' = [live EXCEPT ![r] = FALSE]) \/(live' = live)
    ELSE live' = live
  /\UNCHANGED <<posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* 結果を返した後も動く local の実行を、上限を過ぎた時点で止める（止められなければこの 1 歩は起きない。決定表 15 行目） *)
Reap(r) ==
  /\up
  /\Local(Chan(r))
  /\st[r] = DONE
  /\live[r]
  /\exp[r]
  /\live' = [live EXCEPT ![r] = FALSE]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* 終わりの状態の依頼の実行が、自分で止まる（利用者が止めるのを含む） *)
Die(r) ==
  /\live[r]
  /\st[r] \in Ends
  /\live' = [live EXCEPT ![r] = FALSE]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops>>

(* bot が止まる（1 回まで）。課題に書いた・対応中は打ち切った、受け付けたは拾わない。
   local の実行は止めようとし、異常終了では残りうる（request.md:52-57） *)
StopSt(s) == CASE s = ACC -> LOST [] s \in { WROTE, RUN } -> CUT [] OTHER -> s
Stop ==
  /\up
  /\stops < 1
  /\up' = FALSE
  /\stops' = stops + 1
  /\st' = [m \in Msgs |-> StopSt(st[m])]
  /\\E Left \in SUBSET Msgs : live' = [m \in Msgs |-> IF Local(Chan(m)) /\(m \notin Left) THEN FALSE ELSE live[m]]
  /\UNCHANGED <<posted, onTime, exp, why, dup, issueN, comN, busyAt>>

(* bot を起動し直す。残った local の実行を止めようとし、止められないこともある（request.md:57-59） *)
Boot ==
  /\~up
  /\up' = TRUE
  /\\E Kill \in SUBSET Msgs : live' = [m \in Msgs |-> IF Local(Chan(m)) /\(m \in Kill) THEN FALSE ELSE live[m]]
  /\UNCHANGED <<st, posted, onTime, exp, why, dup, issueN, comN, busyAt, stops>>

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

(* P-3・request.md:38: 同じチャンネルで動いている（受け付けた・課題に書いた・対応中）依頼は 1 件以下 *)
OneActive == \A c \in Chs : Cardinality({ m \in Msgs : (Chan(m) = c) /\(st[m] \in Active) }) <= 1
(* F5「呼ぶ側の分岐」の量が重なる: local のチャンネルで止まっていない実行は 1 件以下 *)
LiveAtMostOne == \A c \in Chs : Local(c) => (Cardinality({ m \in Msgs : (Chan(m) = c) /\live[m] }) <= 1)
(* 断るのは動いている依頼があるときだけ、受け付けるのは無いときだけ（取りこぼさない。request.md:40-50・F5-10・F5 境界値） *)
RefuseJustified == \A m \in Msgs : (st[m] = REF) => (busyAt[m] \in { BUSYA, BUSYL })
AcceptJustified == \A m \in Msgs : (st[m] \in Active \union { DONE, CUT, LOST }) => (busyAt[m] = IDLE)
(* 課題とコメントは 1 件だけ（request.md:167） *)
IssueOnce == \A m \in Msgs : (issueN[m] <= 1) /\(comN[m] <= 1) /\((Parent(m) # m) => (issueN[m] = 0))
(* 上限の後に付いた結果のコメントは返さない（F5「測る値」・F3「呼ぶ側の分岐」） *)
DoneOnTime == \A m \in Msgs : (st[m] = DONE) => onTime[m]
(* 終わりの状態から戻らない（失敗した発言の再送で受け付け直す 1 歩を除く。request.md:32・:171） *)
TerminalStable == [][\A m \in Msgs : ((st[m] \in Ends) /\(dup'[m] = dup[m])) => (st'[m] = st[m])]_vars
(* P-3・request.md:47・Q-S-063・F1-36: 断った依頼は、同じ発言の送り直しが届いても、動いている依頼が終わっても、断ったまま動かない *)
RefStays == [][\A m \in Msgs : (st[m] = REF) => (st'[m] = REF)]_vars
(* 必ず終わる *)
Termination == \A m \in Msgs : (st[m] \in Active) ~> (st[m] \in Ends)
====
