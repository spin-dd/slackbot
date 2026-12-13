---- MODULE pcn ----
\* 周 5 の狭いパス: Q-S-049・F7-11・F7-12（残った実行を止められず依頼を待たせるとき、順番待ちに入った依頼のスレッドへ「前の実行が止まっていない」の文を依頼ごとに 1 回返す。止まったら次の依頼を対応中に進め、文はもう返さない）。
\* pcq.tla を拡張し、文の数 notes[m] を足す。文は、依頼が順番待ちに入る行為（Enter）のときに、そのチャンネルに異常終了で残った実行（cause = stop で live）が在れば 1 回だけ返す。
EXTENDS pcq

CONSTANTS NoteMode   \* "ok" | "always"（残った実行が無くても文を返す）| "none"（返さない）| "redo"（残った実行が止まるときにも返し直す）

VARIABLE notes
varsN == <<vars, notes>>
M3 == DOMAIN [m1 |-> 0, m2 |-> 0, m3 |-> 0]   \* 依頼 3 件（pc_stop.cfg の Msgs と同じ）

LeftIn(c) == \E w \in Msgs : Chan(w) = c \land Local(c) \land cause[w] = "stop" \land live[w]

InitN == Init \land notes = [m \in Msgs |-> 0]

EnterN(r) == Enter(r) \land notes' = [notes EXCEPT ![r] = @ + (IF st'[r] = "waiting"
                                                     THEN (CASE NoteMode = "ok"     -> IF LeftIn(Chan(r)) THEN 1 ELSE 0
                                                             [] NoteMode = "always" -> 1
                                                             [] NoteMode = "redo"   -> IF LeftIn(Chan(r)) THEN 1 ELSE 0
                                                             [] OTHER               -> 0)
                                                     ELSE 0)]
\* 残った実行が止まるとき（Die か KillLeft）。redo の陽性対照だけが、待っている依頼に文を返し直す
Released(r) == notes' = IF NoteMode = "redo"
                          THEN [m \in Msgs |-> IF st[m] = "waiting" \land Chan(m) = Chan(r) THEN notes[m] + 1 ELSE notes[m]]
                          ELSE notes
DieN(r)      == Die(r) \land Released(r)
KillLeftN(r) == KillLeft(r) \land Released(r)
Other(r)     == (Deliver(r) \lor Redeliver(r) \lor Write(r) \lor LaunchFail(r) \lor Post(r) \lor NoResult(r)
                 \lor Expire(r) \lor Result(r) \lor Cut(r) \lor Reap(r)) \land UNCHANGED notes
PromoteN(c)  == Promote(c) \land UNCHANGED notes
StopN        == Stop("bot") \land UNCHANGED notes
QuietN       == Quiet \land UNCHANGED notes

NextN == QuietN
         \lor (\E r \in Msgs : EnterN(r) \lor DieN(r) \lor KillLeftN(r) \lor Other(r))
         \lor (\E c \in Chs : PromoteN(c))
         \lor StopN

FairN == (\A r \in Msgs : WF_varsN(Deliver(r) \land UNCHANGED notes) \land WF_varsN(Write(r) \land UNCHANGED notes) \land WF_varsN(EnterN(r))
                            \land WF_varsN(Result(r) \land UNCHANGED notes) \land WF_varsN(Cut(r) \land UNCHANGED notes)
                            \land WF_varsN(Expire(r) \land UNCHANGED notes) \land WF_varsN(DieN(r)) \land WF_varsN(Reap(r) \land UNCHANGED notes)
                            \land WF_varsN(KillLeftN(r)))
         \land (\A c \in Chs : WF_varsN(PromoteN(c)))
SpecN == InitN \land [][NextN]_varsN \land FairN

\* 文は依頼ごとに 1 回まで
NoticeOnce == \A m \in Msgs : notes[m] <= 1
\* 残った実行のために待っている依頼は、文を返してある（F7-11）
WaitingWarned == \A m \in Msgs : (st[m] = "waiting" \land LeftIn(Chan(m))) => notes[m] = 1
\* 文が増えるのは、依頼が順番待ちに入った 1 歩だけで、そのとき残った実行が在る場合だけである。残った実行が止まった後・次の依頼が対応中に進むときには返らない（F7-12）
NoticeOnlyOnEntry == [][\A m \in Msgs :
                          notes'[m] # notes[m] =>
                            (st[m] = "wrote" \land st'[m] = "waiting" \land LeftIn(Chan(m)) \land notes'[m] = notes[m] + 1)]_varsN
\* 順番待ちに入ったとき残った実行が無ければ文は返らない
NoNoticeWithoutLeft == [][\A m \in Msgs :
                          (st[m] = "wrote" \land st'[m] = "waiting" \land ~LeftIn(Chan(m))) => notes'[m] = notes[m]]_varsN
\* 文を返された依頼は、順番待ちの後の状態にいる
NoticeAfterWait == \A m \in Msgs : notes[m] = 1 => ~(st[m] = "none" \lor st[m] = "accepted" \lor st[m] = "wrote")
\* F7-12: 残った実行が止まった後に待っている依頼は、いずれ対応中に進むか終わる
ReleasedMoves == \A m \in Msgs : (st[m] = "waiting" \land ~LeftIn(Chan(m))) ~> (st[m] # "waiting")
====
