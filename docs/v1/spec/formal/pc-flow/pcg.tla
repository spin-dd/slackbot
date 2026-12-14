---- MODULE pcg ----
\* 周 8 の 2 回目: Q-S-056（request.md F5 測る値）・F3-29・F5-22。
\* 時間の上限を過ぎて打ち切る前に課題のコメントを読むとき、GitHub から読めなければ読めるまで待たずに打ち切り、
\* 打ち切りの文に課題を確かめるよう案内する一文（nt）を添える。上限の前なら読み直して結果を返す（F3-29）。
\* gh は GitHub が今コメントを読めるか。dwn は m1 が対応中で上限の前に読めなくなったことがあるか（F3-29 の到達の確かめ用。状態を増やさないよう m1 だけを見張る）。
\* NoteScope は案内の一文を添える文の読み方: all は書く文（打ち切った・止められなかった（local）・止められなかった（cloud））のどれにも添える、
\* stopped は「打ち切った」の文（local で実行を止められたとき）にだけ添える（request.md:548・:561 の「止められなかった」だけを書く、を字句どおりに読む）。
EXTENDS pc

CONSTANTS UnreadCut,
          NoteOn,
          NoteScope

VARIABLES gh, nt, dwn
varsG == <<vars, gh, nt, dwn>>

InitG == Init \land gh = TRUE \land nt = [m \in Msgs |-> FALSE] \land dwn = FALSE

Flip == (gh' = \lnot gh)
        \land (dwn' = (dwn \lor (gh \land st["m1"] = "running" \land \lnot expired["m1"])))
        \land UNCHANGED <<vars, nt>>

ResultG(r) == Result(r) \land gh \land UNCHANGED <<gh, nt, dwn>>

CutReadG(r) == Cut(r) \land gh \land UNCHANGED <<gh, nt, dwn>>

CutUnreadG(r) ==
  UnreadCut \land (\lnot gh) \land st[r] = "running" \land expired[r]
  \land st' = [st EXCEPT ![r] = "cut"]
  \land cause' = [cause EXCEPT ![r] = "timeout"]
  \land ((live' = [live EXCEPT ![r] = FALSE]) \lor (r \notin Hung \land live' = live))
  \land nt' = [nt EXCEPT ![r] = NoteOn \land (NoteScope = "all" \lor (Local(Chan(r)) \land \lnot live'[r]))]
  \land UNCHANGED <<posted, late, expired, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops, gh, dwn>>

Others(r) == Deliver(r) \lor Redeliver(r) \lor Write(r) \lor Enter(r) \lor LaunchFail(r)
             \lor Post(r) \lor NoResult(r) \lor Expire(r) \lor Die(r) \lor Reap(r)

NextG == (Quiet \land UNCHANGED <<gh, nt, dwn>>)
         \lor Flip
         \lor (\E r \in Msgs : (Others(r) \land UNCHANGED <<gh, nt, dwn>>) \lor ResultG(r) \lor CutReadG(r) \lor CutUnreadG(r))
         \lor (\E c \in Chs : Promote(c) \land UNCHANGED <<gh, nt, dwn>>)
         \lor (Stop("bot") \land UNCHANGED <<gh, nt, dwn>>)

\* 公平性: pc と同じ。ResultG・CutReadG・CutUnreadG は 1 つにまとめる（上限の後は読めても読めなくても必ずどちらかが進む）
FairG == (\A r \in Msgs : WF_vars(Deliver(r)) \land WF_vars(Write(r)) \land WF_vars(Enter(r))
                            \land WF_vars(ResultG(r) \lor CutReadG(r) \lor CutUnreadG(r))
                            \land WF_vars(Expire(r)) \land WF_vars(Die(r)) \land WF_vars(Reap(r)))
         \land (\A c \in Chs : WF_vars(Promote(c)))
SpecG == InitG \land [][NextG]_varsG \land FairG

ASSUME NoteScope = "all" \lor NoteScope = "stopped"

TypeOKG == TypeOK \land gh \in BOOLEAN \land nt \in [Msgs -> BOOLEAN] \land dwn \in BOOLEAN

\* 上限の前に結果のコメントが付いたのに打ち切るのは、読めずに案内の一文を添えたときだけ（黙って失わない）
CutOnTimeNoted == \A m \in Msgs : (cause[m] = "timeout" \land posted[m] \land \lnot late[m]) => nt[m]
\* 案内の一文は時間の上限で打ち切ったときだけ
NoteOnlyOnTimeout == \A m \in Msgs : nt[m] => (st[m] = "cut" \land cause[m] = "timeout")
====
