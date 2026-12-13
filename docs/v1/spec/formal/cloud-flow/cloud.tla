---- MODULE cloud ----
\* クラウドの形の依頼の状態（cloud.md 共通「依頼の状態」・G1〜G5・request.md 共通「結果のコメントの印」。v1・周 2 の 2 回目のレビューの版）。
\* 依頼 m1: i1 の新しい依頼 / m2・m3: i1 への続きの依頼 / m4: i2 の新しい依頼（Msgs に入れたものだけ動く）
\* 結果の判断は、成功の知らせ（workflow_run の終わり）を受けた時点の課題のコメントを読んで行う（G3・Q-S-020）。
\* 作業の終わりの知らせが来ないまま待つ時間を過ぎたら失敗にする（G2・Q-S-019）。
\* 来た順は受付に依頼が届いた順（stamp は届いた時に付ける）。先に届いた依頼が「受け付けた」「課題に書いた」にいる間は、後の依頼は追い越して作業中に進まない（cloud.md 共通「依頼の状態」・G4-13・P-3）。
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Msgs,
          UniqueMark,    \* TRUE: 印が依頼ごとに別（課題のコメントを読むとき、その依頼の印だけを探す）
          Dedup,         \* TRUE: Slack の同じ発言の再送を捨てる
          GuardPromote,  \* TRUE: 作業中が無いときだけ順番待ちから進める
          StrictQueue,   \* TRUE: 順番待ちがあれば直接 作業中 に進めない
          GuardTerminal, \* TRUE: 終わりの状態の依頼への知らせは何もしない
          ReadCheck,     \* TRUE: 成功の知らせを受けた時点で課題のコメントを読んで決める。FALSE: 先に届いた印のコメントの知らせで決める（前の版）
          ReacceptAny,   \* TRUE: どの失敗でも、再送された発言を受け付け直す（前の版の字面）
          Extras,        \* TRUE: 再送・やり直しの動きも入れる（状態が増える）
          NoStart,       \* TRUE: workflow が起動せず、知らせも来ないことがある
          LossOK,        \* TRUE: GitHub の知らせが 1 つ失われることがある
          HasTimeout,    \* TRUE: 待つ時間を過ぎた作業中の依頼を、知らせが来なくても見つけて失敗にする（Q-S-019）
          TmoCut,        \* TRUE: 時間切れ（timed_out）で終わった知らせも、取り消しと同じに打ち切る（G5）。FALSE: 失敗にする（前の版）
          StrayOn,       \* TRUE: 作業を頼むコメントで起動した実行でない実行の終わりの知らせが 1 つ届くことがある（G2）
          StrayIgnore    \* TRUE: その知らせでは依頼の状態を変えない（G2）。FALSE: 作業中の依頼の終わりと取り違える（前の版）

Chs == { "i1", "i2" }
Issue(m) == IF m = "m4" THEN "i2" ELSE "i1"
Terminal == { "done", "cut", "fail" }
HaltOn == TRUE     \* 受付の応答の後の処理が、途中で止まることがある（Q-S-034）
PatrolOn == TRUE   \* 見回りが、止まった依頼を失敗にする（Q-S-034）。進まない順番待ちを進める Promote は見回りの動きでもある
Arrival == TRUE    \* 来た順は届いた順: 先に届いた依頼が「受け付けた」「課題に書いた」にいる間は追い越さない（RT7・G4-13）。陽性対照は cfg で Off に差し替える
TimerFromState == TRUE  \* 置いた前提: 作業中にした後で作業を頼むコメントを付ける前に止まった依頼にも、待つ時間が数えられる（cloud.md G2「測る値」の、作業中に進めたときの時刻から数える決まり）。観察は cfg で Off に差し替える
Off == FALSE

VARIABLES st, run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp,
          cred, badFail, lost, seen, why, hit
vars == <<st, run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

Init == /\ st = [m \in Msgs |-> "none"]
        /\ run = [m \in Msgs |-> "none"]     \* none queued running ok tout bad nostart
        /\ cm = [m \in Msgs |-> "none"]      \* none plain marked（GitHub の今の状態）
        /\ evR = [m \in Msgs |-> "none"]     \* workflow_run の終わりの知らせ（届く前）
        /\ dupR = [m \in Msgs |-> FALSE]
        /\ rerun = [m \in Msgs |-> FALSE]
        /\ dup = [m \in Msgs |-> FALSE]
        /\ issueN = [m \in Msgs |-> 0]
        /\ comN = [m \in Msgs |-> 0]
        /\ stamp = [m \in Msgs |-> 0]        \* 受付に届いた順（届いた時に付ける）
        /\ nextStamp = 1
        /\ cred = [m \in Msgs |-> "-"]       \* 結果として返したコメントの持ち主の依頼
        /\ badFail = [m \in Msgs |-> FALSE]  \* 結果のコメントが在るのに「付かなかった」で失敗にした
        /\ lost = 0
        /\ seen = [m \in Msgs |-> FALSE]     \* 前の版の判断だけが使う: 印のコメントの知らせを受けた
        /\ why = [m \in Msgs |-> "-"]        \* 失敗の理由 issue（課題を作れず）・other・stop（止まった処理を見回りが失敗にした）・tmo（時間切れを失敗にした。前の版だけ）
        /\ hit = [m \in Msgs |-> FALSE]     \* 前の版だけ: その知らせを自分の作業の終わりと取り違えた

Working(i) == { m \in Msgs : Issue(m) = i /\ st[m] = "working" }
Waiting(i) == { m \in Msgs : Issue(m) = i /\ st[m] = "waiting" }
New(m) == m \in { "m1", "m4" }
\* 同じ課題で、m より先に届き、まだ「受け付けた」「課題に書いた」にいる依頼（止まったものを含む）
Pend(m) == { w \in Msgs : Issue(w) = Issue(m) /\ stamp[w] < stamp[m] /\ st[w] \in { "accepted", "wrote", "zacc", "zwrote" } }

Deliver(r) ==
  /\ st[r] = "none"
  /\ (New(r) \/ issueN["m1"] >= 1)
  /\ st' = [st EXCEPT ![r] = "accepted"]
  /\ stamp' = [stamp EXCEPT ![r] = nextStamp]
  /\ nextStamp' = nextStamp + 1
  /\ UNCHANGED <<run, cm, evR, dupR, rerun, dup, issueN, comN, cred, badFail, lost, seen, why, hit>>

\* Slack の再送。Dedup なら捨てる。課題を作れずに失敗した発言の再送は受け付け直す（G1 エラー。新しい依頼として届いた順に並ぶ）
Redeliver(r) ==
  /\ Extras
  /\ st[r] # "none" /\ ~dup[r]
  /\ dup' = [dup EXCEPT ![r] = TRUE]
  /\ IF st[r] = "fail" /\ (ReacceptAny \/ (issueN[r] = 0 /\ comN[r] = 0))
        THEN /\ st' = [st EXCEPT ![r] = "accepted"]
             /\ stamp' = [stamp EXCEPT ![r] = nextStamp]
             /\ nextStamp' = nextStamp + 1
             /\ UNCHANGED <<run, cm, evR, dupR, rerun, issueN, comN, cred, badFail, lost, seen, why, hit>>
        ELSE /\ ~Dedup /\ st[r] \in { "wrote", "waiting", "working", "done", "cut", "fail" }
             /\ IF New(r) THEN issueN' = [issueN EXCEPT ![r] = @ + 1] /\ comN' = comN
                          ELSE comN' = [comN EXCEPT ![r] = @ + 1] /\ issueN' = issueN
             /\ UNCHANGED <<st, run, cm, evR, dupR, rerun, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

Write(r) ==
  /\ st[r] = "accepted"
  /\ \/ /\ st' = [st EXCEPT ![r] = "wrote"]
        /\ IF New(r) THEN issueN' = [issueN EXCEPT ![r] = @ + 1] /\ comN' = comN
                     ELSE comN' = [comN EXCEPT ![r] = @ + 1] /\ issueN' = issueN
        /\ why' = why
     \/ /\ st' = [st EXCEPT ![r] = "fail"]
        /\ why' = [why EXCEPT ![r] = "issue"]
        /\ UNCHANGED <<issueN, comN>>
  /\ UNCHANGED <<run, cm, evR, dupR, rerun, dup, stamp, nextStamp, cred, badFail, lost, seen, hit>>

\* 作業を頼むコメントを付ける。付けられなければ失敗
StartRun(m) ==
  \/ /\ st' = [st EXCEPT ![m] = "working"]
     /\ run' = [run EXCEPT ![m] = "queued"]
     /\ why' = why
  \/ /\ st' = [st EXCEPT ![m] = "fail"]
     /\ why' = [why EXCEPT ![m] = "other"]
     /\ run' = run
  \/ /\ HaltOn      \* 状態を「作業中」に残した後、作業を頼むコメントを付ける前に処理が止まった（Q-S-034）。待つ時間の後に失敗にする
     /\ st' = [st EXCEPT ![m] = "working"]
     /\ run' = run
     /\ why' = why

Enter(r) ==
  /\ st[r] = "wrote"
  /\ IF Working(Issue(r)) = {} /\ (~StrictQueue \/ Waiting(Issue(r)) = {}) /\ (~Arrival \/ Pend(r) = {})
        THEN StartRun(r)
        ELSE /\ st' = [st EXCEPT ![r] = "waiting"] /\ run' = run /\ why' = why
  /\ UNCHANGED <<cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, hit>>

Promote(r) ==
  /\ r \in Chs
  /\ Waiting(r) # {}
  /\ (~GuardPromote \/ Working(r) = {})
  /\ \E m \in Waiting(r) : /\ \A w \in Waiting(r) : stamp[m] <= stamp[w]
                           /\ (~Arrival \/ Pend(m) = {})
                           /\ StartRun(m)
  /\ UNCHANGED <<cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, hit>>

\* GitHub Actions: workflow が起動する（起動しないこともある）
BeginRun(r) ==
  /\ run[r] = "queued"
  /\ \/ run' = [run EXCEPT ![r] = "running"]
     \/ /\ NoStart
        /\ run' = [run EXCEPT ![r] = "nostart"]
  /\ UNCHANGED <<st, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

\* 作業が課題にコメントを付ける。印を初めから付けるか、後から編集で付ける
PostC(r) ==
  /\ run[r] = "running" /\ cm[r] = "none"
  /\ \/ cm' = [cm EXCEPT ![r] = "marked"]
     \/ cm' = [cm EXCEPT ![r] = "plain"]
  /\ UNCHANGED <<st, run, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

EditC(r) ==
  /\ run[r] = "running" /\ cm[r] = "plain"
  /\ cm' = [cm EXCEPT ![r] = "marked"]
  /\ UNCHANGED <<st, run, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

\* 前の版の判断（ReadCheck = FALSE）だけ: 印のコメントの知らせを受けたことを覚える
Notice(r) ==
  /\ ~ReadCheck
  /\ cm[r] = "marked" /\ ~seen[r]
  /\ seen' = [seen EXCEPT ![r] = TRUE]
  /\ UNCHANGED <<st, run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, why, hit>>

EndRun(r, k) ==
  /\ run[r] = "running"
  /\ run' = [run EXCEPT ![r] = k]
  /\ evR' = [evR EXCEPT ![r] = k]
  /\ UNCHANGED <<st, cm, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>
EndOk(r)   == EndRun(r, "ok")
EndTout(r) == EndRun(r, "tout")
EndBad(r)  == EndRun(r, "bad")
EndTmo(r)  == EndRun(r, "tmo")      \* GitHub が時間切れ（timed_out）で終わったと知らせる。EndTout は取り消し（cancelled）

\* 利用者が GitHub の画面で終わった workflow をやり直す（G2・G3）。同じ印のコメントが付き、終わりの知らせがもう一度来る（結果は成功・取り消し・失敗のどれにもなりうる）
Rerun(r) ==
  /\ Extras
  /\ st[r] \in Terminal /\ ~rerun[r] /\ run[r] \in { "ok", "tout", "bad", "tmo" } /\ evR[r] = "none"
  /\ rerun' = [rerun EXCEPT ![r] = TRUE]
  /\ cm' = [cm EXCEPT ![r] = "marked"]
  /\ \E k \in { "ok", "tout", "bad", "tmo" } : evR' = [evR EXCEPT ![r] = k]
  /\ UNCHANGED <<st, run, dupR, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

\* GitHub が同じ知らせを送り直す
DupR(r) ==
  /\ Extras
  /\ evR[r] = "none" /\ ~dupR[r] /\ run[r] \in { "ok", "tout", "bad", "tmo" } /\ st[r] \in Terminal
  /\ dupR' = [dupR EXCEPT ![r] = TRUE] /\ evR' = [evR EXCEPT ![r] = run[r]]
  /\ UNCHANGED <<st, run, cm, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

\* 課題のコメントのうち、その依頼の印の付いたものを探す。印が依頼ごとに別でなければ、同じ課題のほかの依頼のコメントも当たる
Found(r) == IF UniqueMark THEN { r } ELSE { m \in Msgs : Issue(m) = Issue(r) /\ cm[m] = "marked" }

\* 受付が workflow_run の終わりの知らせを受ける（G5・G2 エラー・G3）
HandleR(r) ==
  /\ evR[r] # "none"
  /\ evR' = [evR EXCEPT ![r] = "none"]
  /\ IF st[r] = "working" \/ (~GuardTerminal /\ st[r] \in Terminal)
        THEN CASE evR[r] = "tout" -> /\ st' = [st EXCEPT ![r] = "cut"]
                                    /\ UNCHANGED <<cred, badFail, why>>
               [] evR[r] = "tmo"  -> IF TmoCut
                                       THEN /\ st' = [st EXCEPT ![r] = "cut"]
                                            /\ UNCHANGED <<cred, badFail, why>>
                                       ELSE /\ st' = [st EXCEPT ![r] = "fail"]
                                            /\ why' = [why EXCEPT ![r] = "tmo"]
                                            /\ UNCHANGED <<cred, badFail>>
               [] evR[r] = "bad"  -> /\ st' = [st EXCEPT ![r] = "fail"]
                                    /\ why' = [why EXCEPT ![r] = "other"]
                                    /\ UNCHANGED <<cred, badFail>>
               [] evR[r] = "ok"   ->
                    IF ReadCheck
                       THEN IF UniqueMark /\ cm[r] = "marked"
                               THEN /\ st' = [st EXCEPT ![r] = "done"]
                                    /\ cred' = [cred EXCEPT ![r] = r]
                                    /\ UNCHANGED <<badFail, why>>
                            ELSE IF ~UniqueMark /\ Found(r) # {}
                               THEN \E f \in Found(r) :
                                       /\ st' = [st EXCEPT ![r] = "done"]
                                       /\ cred' = [cred EXCEPT ![r] = f]
                                       /\ UNCHANGED <<badFail, why>>
                               ELSE /\ st' = [st EXCEPT ![r] = "fail"]
                                    /\ why' = [why EXCEPT ![r] = "other"]
                                    /\ UNCHANGED <<cred, badFail>>
                       ELSE IF seen[r]
                               THEN /\ st' = [st EXCEPT ![r] = "done"]
                                    /\ cred' = [cred EXCEPT ![r] = r]
                                    /\ UNCHANGED <<badFail, why>>
                               ELSE /\ st' = [st EXCEPT ![r] = "fail"]
                                    /\ why' = [why EXCEPT ![r] = "other"]
                                    /\ badFail' = [badFail EXCEPT ![r] = (cm[r] = "marked")]
                                    /\ UNCHANGED cred
        ELSE UNCHANGED <<st, cred, badFail, why>>
  /\ UNCHANGED <<run, cm, dupR, rerun, dup, issueN, comN, stamp, nextStamp, lost, seen, hit>>

Drop(r) ==
  /\ LossOK /\ lost < 1
  /\ evR[r] # "none"
  /\ evR' = [evR EXCEPT ![r] = "none"] /\ lost' = lost + 1
  /\ UNCHANGED <<st, run, cm, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, seen, why, hit>>

\* 待つ時間（60 分）を過ぎた作業中の依頼を、知らせが来なくても見つけて失敗にする（G2・Q-S-019）。
\* 待つ時間は雛形の上限（30 分）より長いので、動いている最中の workflow に対しては過ぎない。
\* TimerFromState が偽の観察では、作業を頼むコメントを付けていない作業中の依頼（run = "none"）には待つ時間が数えられない（cloud.md G2「測る値」に、作業中に進めたときの時刻から数える決まりが無かったときの字面）
Timeout(r) ==
  /\ HasTimeout
  /\ st[r] = "working" /\ run[r] # "running"
  /\ (TimerFromState \/ run[r] # "none")
  /\ st' = [st EXCEPT ![r] = "fail"]
  /\ why' = [why EXCEPT ![r] = "other"]
  /\ UNCHANGED <<run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, hit>>

\* 作業を頼むコメントで起動した実行でない実行（ほかのコメントで作られ、起動の条件に当たらず何もしなかった実行など）の終わりの知らせが届く（G2・G2-7）。
\* StrayIgnore なら受付は状態を変えない（何も起きない 1 歩）。そうでなければ（前の版）作業中の依頼の終わりの知らせと取り違える。取り違えは 1 回まで
Stray(i) ==
  /\ StrayOn
  /\ \/ /\ (StrayIgnore \/ Working(i) = {})
        /\ UNCHANGED vars
     \/ /\ ~StrayIgnore /\ \A w \in Msgs : ~hit[w]
        /\ \E m \in Working(i), k \in { "ok", "tout", "bad", "tmo" } :
              /\ evR[m] = "none"
              /\ evR' = [evR EXCEPT ![m] = k]
              /\ hit' = [hit EXCEPT ![m] = TRUE]
        /\ UNCHANGED <<st, run, cm, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why>>

\* 受付の応答の後の処理が途中で止まる（Q-S-034）。「受け付けた」「課題に書いた」のまま進まなくなる（zacc・zwrote）
Halt(r) ==
  /\ HaltOn
  /\ st[r] \in { "accepted", "wrote" }
  /\ st' = [st EXCEPT ![r] = IF st[r] = "accepted" THEN "zacc" ELSE "zwrote"]
  /\ UNCHANGED <<run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, why, hit>>

\* 見回りが、受け付けてから待つ時間（60 分）を過ぎても「受け付けた」「課題に書いた」のままの依頼を失敗にする（Q-S-034）。待つ時間は応答の後の処理より長いので、止まっていない依頼には当たらない
Patrol(r) ==
  /\ PatrolOn
  /\ st[r] \in { "zacc", "zwrote" }
  /\ st' = [st EXCEPT ![r] = "fail"]
  /\ why' = [why EXCEPT ![r] = "stop"]
  /\ UNCHANGED <<run, cm, evR, dupR, rerun, dup, issueN, comN, stamp, nextStamp, cred, badFail, lost, seen, hit>>

Quiet == /\ \A m \in Msgs : st[m] \in Terminal \union { "none" }
         /\ \A m \in Msgs : evR[m] = "none" /\ run[m] \notin { "queued", "running" }
         /\ UNCHANGED vars

Next == \/ Quiet
        \/ \E r \in Msgs : Deliver(r) \/ Redeliver(r) \/ Write(r) \/ Enter(r) \/ BeginRun(r) \/ PostC(r) \/ EditC(r)
                           \/ Notice(r) \/ EndOk(r) \/ EndTout(r) \/ EndBad(r) \/ Rerun(r) \/ HandleR(r)
                           \/ DupR(r) \/ Drop(r) \/ Timeout(r) \/ EndTmo(r) \/ Halt(r) \/ Patrol(r)
        \/ \E i \in Chs : Promote(i) \/ Stray(i)

Fair == /\ \A r \in Msgs : WF_vars(Deliver(r)) /\ WF_vars(Write(r)) /\ WF_vars(Enter(r)) /\ WF_vars(BeginRun(r))
                           /\ WF_vars(EndOk(r) \/ EndTout(r) \/ EndBad(r) \/ EndTmo(r))
                           /\ WF_vars(HandleR(r)) /\ WF_vars(Timeout(r)) /\ WF_vars(Patrol(r))
        /\ \A r \in Chs : WF_vars(Promote(r))
Spec == Init /\ [][Next]_vars /\ Fair

TypeOK == st \in [Msgs -> { "none", "accepted", "wrote", "waiting", "working", "done", "cut", "fail", "zacc", "zwrote" }]
AtMostOneWorking == \A i \in Chs : Cardinality(Working(i)) <= 1
\* 順番待ちの依頼を作業中の依頼が追い越さず（来た順）、先に届いて「受け付けた」「課題に書いた」にいる依頼も追い越さない
FIFO == /\ \A i \in Chs : \A r \in Working(i) : \A w \in Waiting(i) : stamp[r] < stamp[w]
        /\ \A i \in Chs : \A r \in Working(i) : Pend(r) = {}
IssueOnce == \A m \in Msgs : issueN[m] <= 1 /\ comN[m] <= 1 /\ (~New(m) => issueN[m] = 0)
\* G5: 時間切れで終わった作業を失敗にしない／G2: 無関係な実行の知らせで作業中の依頼を終わらせない
TmoNotFail == \A m \in Msgs : why[m] # "tmo"
NoStrayEnd == \A m \in Msgs : ~(hit[m] /\ st[m] \in Terminal)
CorrectAttr == \A m \in Msgs : st[m] = "done" => cred[m] = m
DoneHasResult == \A m \in Msgs : st[m] = "done" => cm[cred[m]] = "marked"
NoBadFail == \A m \in Msgs : ~badFail[m]
TerminalStable == [][\A m \in Msgs : (st[m] \in Terminal /\ dup'[m] = dup[m]) => st'[m] = st[m]]_vars
Active == { "accepted", "wrote", "waiting", "working", "zacc", "zwrote" }
Termination == \A m \in Msgs : (st[m] \in Active) ~> (st[m] \in Terminal)
====
