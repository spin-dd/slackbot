---- MODULE pc ----
\* PC の形の依頼の状態（request.md 共通「依頼の状態」・F1〜F5・Q-S-002・Q-S-013。v1・周 2 の 2 回目のレビューの版）。
\* 依頼 m1: c1 の新しい依頼 / m2: m1 の課題への続きの依頼(c1) / m3: c1 の新しい依頼 / m4: c2 の新しい依頼
\* c1 の実行の方法は ModeC1（local か cloud）、c2 は local。
\* 来た順は bot に依頼が届いた順（stamp は届いた時に付ける）。同じチャンネルで先に届いた依頼が「受け付けた」「課題に書いた」にいる間は、後の依頼は追い越して対応中に進まない（request.md 共通「依頼の状態」・F1-25・F5-8・P-3）。
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Msgs,       \* 依頼の集合
          ModeC1,       \* "local" | "cloud"
          StrictQueue,  \* TRUE: 順番待ちがあれば直接 対応中 に進めない（追い越さない）
          UniqueMark,   \* TRUE: 結果のコメントの印が依頼ごとに違う
          Dedup,        \* TRUE: 同じ発言の再送を捨てる
          GuardPromote, \* TRUE: 対応中が無いときだけ順番待ちから進める
          GuardLive,    \* TRUE: local は打ち切った実行が止まるまで次を始めない
          CutGuard,     \* TRUE: 上限の前に付いた結果のコメントがあれば打ち切らない
          StopKills     \* TRUE: bot が止まるとき local の実行も止める

Chs == { "c1", "c2" }
Chan(m)   == IF m = "m4" THEN "c2" ELSE "c1"
Parent(m) == IF m = "m2" THEN "m1" ELSE m
Issue(m)  == Parent(m)
Local(c)  == IF c = "c1" THEN ModeC1 = "local" ELSE TRUE
Terminal  == { "done", "cut", "fail", "lost" }
Hung == {}          \* 自分では止まらない実行（hung）の依頼の集合（bot が止めるまで生きている）
ReapOn == TRUE      \* 結果を返した・失敗した local の実行が、上限を過ぎても止まっていなければ bot が止める（Q-S-035）
Arrival == TRUE     \* 来た順は届いた順: 先に届いた依頼が「受け付けた」「課題に書いた」にいる間は追い越さない（RT7・F1-25）。陽性対照は cfg で Off に差し替える
Off == FALSE

VARIABLES st, live, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops
vars == <<st, live, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

Init == /\ st = [m \in Msgs |-> "none"]
        /\ live = [m \in Msgs |-> FALSE]
        /\ posted = [m \in Msgs |-> FALSE]
        /\ late = [m \in Msgs |-> FALSE]
        /\ expired = [m \in Msgs |-> FALSE]
        /\ cause = [m \in Msgs |-> "-"]
        /\ issueN = [m \in Msgs |-> 0]
        /\ comN = [m \in Msgs |-> 0]
        /\ stamp = [m \in Msgs |-> 0]       \* bot に届いた順（届いた時に付ける）
        /\ nextStamp = 1
        /\ dup = [m \in Msgs |-> FALSE]
        /\ cmts = [m \in Msgs |-> <<>>]
        /\ attrib = [m \in Msgs |-> "-"]
        /\ stops = 0

Running(c) == { m \in Msgs : Chan(m) = c /\ st[m] = "running" }
Waiting(c) == { m \in Msgs : Chan(m) = c /\ st[m] = "waiting" }
LiveIn(c)  == { m \in Msgs : Chan(m) = c /\ live[m] }
CanRun(c)  == Running(c) = {} /\ (~GuardLive \/ ~Local(c) \/ LiveIn(c) = {})
\* 同じチャンネルで、m より先に届き、まだ「受け付けた」「課題に書いた」にいる依頼
Pend(m) == { w \in Msgs : Chan(w) = Chan(m) /\ stamp[w] < stamp[m] /\ st[w] \in { "accepted", "wrote" } }

Deliver(r) ==
  /\ st[r] = "none"
  /\ (Parent(r) = r \/ issueN[Parent(r)] >= 1)
  /\ st' = [st EXCEPT ![r] = "accepted"]
  /\ stamp' = [stamp EXCEPT ![r] = nextStamp]
  /\ nextStamp' = nextStamp + 1
  /\ UNCHANGED <<live, posted, late, expired, cause, issueN, comN, dup, cmts, attrib, stops>>

Redeliver(r) ==
  /\ st[r] # "none" /\ ~dup[r]
  /\ dup' = [dup EXCEPT ![r] = TRUE]
  /\ IF st[r] = "fail" /\ cause[r] = "issue"
        THEN /\ st' = [st EXCEPT ![r] = "accepted"]      \* 課題を作れずに失敗した発言は受け付け直す（F1 エラー。新しい依頼として届いた順に並ぶ）
             /\ cause' = [cause EXCEPT ![r] = "-"]
             /\ stamp' = [stamp EXCEPT ![r] = nextStamp]
             /\ nextStamp' = nextStamp + 1
             /\ UNCHANGED <<live, posted, late, expired, issueN, comN, cmts, attrib, stops>>
        ELSE /\ ~Dedup /\ st[r] \in { "wrote", "waiting", "running", "done", "cut", "fail" }
             /\ IF Parent(r) = r
                   THEN /\ issueN' = [issueN EXCEPT ![r] = @ + 1] /\ comN' = comN
                   ELSE /\ comN' = [comN EXCEPT ![r] = @ + 1] /\ issueN' = issueN
             /\ UNCHANGED <<st, live, posted, late, expired, cause, stamp, nextStamp, cmts, attrib, stops>>

Write(r) ==
  /\ st[r] = "accepted"
  /\ \/ /\ st' = [st EXCEPT ![r] = "wrote"]
        /\ cause' = cause
        /\ IF Parent(r) = r
              THEN /\ issueN' = [issueN EXCEPT ![r] = @ + 1] /\ comN' = comN
              ELSE /\ comN' = [comN EXCEPT ![r] = @ + 1] /\ issueN' = issueN
     \/ /\ st' = [st EXCEPT ![r] = "fail"]
        /\ cause' = [cause EXCEPT ![r] = "issue"]
        /\ UNCHANGED <<issueN, comN>>
  /\ UNCHANGED <<live, posted, late, expired, stamp, nextStamp, dup, cmts, attrib, stops>>

Start(m) ==
  /\ st' = [st EXCEPT ![m] = "running"]
  /\ live' = [live EXCEPT ![m] = TRUE]
  /\ cmts' = [cmts EXCEPT ![Issue(m)] = <<>>]

Enter(r) ==
  /\ st[r] = "wrote"
  /\ IF CanRun(Chan(r)) /\ (~StrictQueue \/ Waiting(Chan(r)) = {}) /\ (~Arrival \/ Pend(r) = {})
        THEN Start(r)
        ELSE /\ st' = [st EXCEPT ![r] = "waiting"] /\ UNCHANGED <<live, cmts>>
  /\ UNCHANGED <<posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, attrib, stops>>

Promote(c) ==
  /\ Waiting(c) # {}
  /\ (~GuardPromote \/ CanRun(c))
  /\ \E m \in Waiting(c) : /\ \A w \in Waiting(c) : stamp[m] <= stamp[w]
                           /\ (~Arrival \/ Pend(m) = {})
                           /\ Start(m)
  /\ UNCHANGED <<posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, attrib, stops>>

LaunchFail(r) ==
  /\ st[r] = "running" /\ live[r] /\ ~posted[r]
  /\ st' = [st EXCEPT ![r] = "fail"]
  /\ live' = [live EXCEPT ![r] = FALSE]
  /\ UNCHANGED <<posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

\* 動いている Claude Code が結果のコメントを課題に付ける（1 回）。上限を過ぎた・もう対応中でないときに付いたら late
Post(r) ==
  /\ live[r] /\ ~posted[r]
  /\ posted' = [posted EXCEPT ![r] = TRUE]
  /\ late' = [late EXCEPT ![r] = expired[r] \/ st[r] # "running"]
  /\ live' = live          \* コメントを付けた後も claude -p は止まるまで動いている（F5-14）
  /\ cmts' = [cmts EXCEPT ![Issue(r)] = Append(@, r)]
  /\ UNCHANGED <<st, expired, cause, issueN, comN, stamp, nextStamp, dup, attrib, stops>>

\* 結果のコメントを付けずに実行が終わる。local は bot が終わりを知れて失敗、cloud は知れず上限を待つ（F2 エラー）
NoResult(r) ==
  /\ live[r] /\ ~posted[r] /\ st[r] = "running"
  /\ live' = [live EXCEPT ![r] = FALSE]
  /\ st' = [st EXCEPT ![r] = IF Local(Chan(r)) THEN "fail" ELSE "running"]
  /\ UNCHANGED <<posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

Expire(r) ==
  /\ ~expired[r] /\ (st[r] = "running" \/ (ReapOn /\ Local(Chan(r)) /\ live[r] /\ st[r] \in { "done", "fail" }))
  /\ expired' = [expired EXCEPT ![r] = TRUE]
  /\ UNCHANGED <<st, live, posted, late, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

Has(s, i) == \E k \in 1..Len(cmts[i]) : cmts[i][k] = s

Result(r) ==
  /\ st[r] = "running" /\ ~late[r]
  /\ LET i == Issue(r) IN
     IF UniqueMark
       THEN /\ Has(r, i)
            /\ attrib' = [attrib EXCEPT ![r] = r]
            /\ cmts' = [cmts EXCEPT ![i] = SelectSeq(@, LAMBDA x : x # r)]
       ELSE /\ Len(cmts[i]) > 0
            /\ attrib' = [attrib EXCEPT ![r] = Head(cmts[i])]
            /\ cmts' = [cmts EXCEPT ![i] = Tail(@)]
  /\ st' = [st EXCEPT ![r] = "done"]
  /\ UNCHANGED <<live, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, stops>>

\* 上限を超えた（時計）。上限の前に付いたコメントが在れば、それを返す側（Result）が先
Cut(r) ==
  /\ st[r] = "running" /\ expired[r]
  /\ (~CutGuard \/ ~(posted[r] /\ ~late[r]))
  /\ st' = [st EXCEPT ![r] = "cut"]
  /\ cause' = [cause EXCEPT ![r] = "timeout"]
  /\ \/ live' = [live EXCEPT ![r] = FALSE]
     \/ /\ r \notin Hung /\ live' = live          \* 止められなかった（自分では止まる実行だけ）
  /\ UNCHANGED <<posted, late, expired, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

\* 止められなかった実行が、あとで止まる
Die(r) ==
  /\ live[r] /\ st[r] \in Terminal /\ r \notin Hung
  /\ live' = [live EXCEPT ![r] = FALSE]
  /\ UNCHANGED <<st, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>
\* 結果を返した・失敗した local の実行が、上限を過ぎても止まっていなければ bot が止める（F5・Q-S-035）。止められないとき（範囲の外。scope.md）は扱わない
Reap(r) ==
  /\ ReapOn /\ Local(Chan(r))
  /\ st[r] \in { "done", "fail" } /\ live[r] /\ expired[r]
  /\ live' = [live EXCEPT ![r] = FALSE]
  /\ UNCHANGED <<st, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>


\* bot が止まって起動し直す（Q-S-002・Q-S-003）。1 回まで
Stop(r) ==
  /\ r = "bot" /\ stops < 1
  /\ st' = [m \in Msgs |-> CASE st[m] = "accepted" -> "lost"
                             [] st[m] \in { "wrote", "waiting", "running" } -> "cut"
                             [] OTHER -> st[m]]
  /\ cause' = [m \in Msgs |-> IF st[m] \in { "wrote", "waiting", "running" } THEN "stop" ELSE cause[m]]
  /\ live' = [m \in Msgs |-> IF StopKills /\ Local(Chan(m)) THEN FALSE ELSE live[m]]
  /\ stops' = stops + 1
  /\ UNCHANGED <<posted, late, expired, issueN, comN, stamp, nextStamp, dup, cmts, attrib>>

Quiet == /\ \A m \in Msgs : st[m] \in Terminal \union { "none" }
         /\ \A m \in Msgs : ~live[m]
         /\ UNCHANGED vars

Procs == Msgs \union { "bot" }
Next == \/ Quiet
        \/ \E r \in Msgs : Deliver(r) \/ Redeliver(r) \/ Write(r) \/ Enter(r) \/ LaunchFail(r)
                           \/ Post(r) \/ NoResult(r) \/ Expire(r) \/ Result(r) \/ Cut(r) \/ Die(r) \/ Reap(r)
        \/ \E c \in Chs : Promote(c)
        \/ Stop("bot")

Fair == /\ \A r \in Msgs : WF_vars(Deliver(r)) /\ WF_vars(Write(r)) /\ WF_vars(Enter(r))
                           /\ WF_vars(Result(r)) /\ WF_vars(Cut(r)) /\ WF_vars(Expire(r)) /\ WF_vars(Die(r)) /\ WF_vars(Reap(r))
        /\ \A c \in Chs : WF_vars(Promote(c))
Spec == Init /\ [][Next]_vars /\ Fair

TypeOK == /\ st \in [Msgs -> { "none", "accepted", "wrote", "waiting", "running", "done", "cut", "fail", "lost" }]
          /\ live \in [Msgs -> BOOLEAN]

AtMostOneRunning == \A c \in Chs : Cardinality(Running(c)) <= 1
LiveAtMostOne == \A c \in Chs : Local(c) => Cardinality(LiveIn(c)) <= 1
\* 順番待ちの依頼を対応中の依頼が追い越さず（来た順）、先に届いて「受け付けた」「課題に書いた」にいる依頼も追い越さない
FIFO == /\ \A c \in Chs : \A r \in Running(c) : \A w \in Waiting(c) : stamp[r] < stamp[w]
        /\ \A c \in Chs : \A r \in Running(c) : Pend(r) = {}
IssueOnce == \A m \in Msgs : issueN[m] <= 1 /\ comN[m] <= 1 /\ (Parent(m) # m => issueN[m] = 0)
CorrectAttr == \A m \in Msgs : st[m] = "done" => attrib[m] = m
DoneOnTime == \A m \in Msgs : st[m] = "done" => ~late[m]
CutNotOnTime == \A m \in Msgs : cause[m] = "timeout" => ~(posted[m] /\ ~late[m])
\* 失敗した発言の再送は新しい依頼として受け付け直す（同じ枠を使い回すので、dup が変わる遷移だけ除く）
TerminalStable == [][\A m \in Msgs : (st[m] \in Terminal /\ dup'[m] = dup[m]) => st'[m] = st[m]]_vars
Active == { "accepted", "wrote", "waiting", "running" }
Termination == \A m \in Msgs : (st[m] \in Active) ~> (st[m] \in Terminal)
====
