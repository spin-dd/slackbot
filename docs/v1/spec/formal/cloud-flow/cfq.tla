---- MODULE cfq ----
(* Q-D-107（cloud.md:130-135・:433）: 見回りが待つ時間を過ぎた受け付けたの依頼を失敗にした後に、課題の作成（続きの依頼ならコメントの付け加え）が GitHub から戻る歩。
   依頼は失敗のまま・作業は頼まない・立った課題（コメント）を記録に残し・課題に失敗の文を 1 回書き・スレッドには何も足さない。
   周 20: 課題に失敗の文を書く歩 LateNoteOk は、有効になったらいつかは実行される（公平性 FairQ）として、
   作成が戻った依頼の課題に失敗の文が書かれる下限の性質 LateNoteWritten を足した（作成が戻ること自体は保証しない——戻らない場合は Q-S-068 の範囲の外）。 *)
EXTENDS cfs
VARIABLES late, noteN, inflight
varsQ == <<vars, late, noteN, inflight>>
NewVars == <<late, noteN, inflight>>
InitQ == Init /\late = [m \in Msgs |-> FALSE] /\noteN = [m \in Msgs |-> 0] /\inflight = [m \in Msgs |-> FALSE]

(* 作成の呼び出しが戻らないまま待つ時間（60 分）を過ぎる（受け付けたの依頼。処理は止まっていない） *)
ExpireSlow(r) ==
  /\st[r] = ACC
  /\~halted[r]
  /\~waited[r]
  /\waited' = [waited EXCEPT ![r] = TRUE]
  /\inflight' = [inflight EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, gh, ask, halted, why, dup, issueN, comN, busyAt, ghost, late, noteN>>

(* 見回りが失敗にした後に、作成が戻る。立った課題（コメント）を記録に残す。作成が戻る前に戻っていれば（issueN・comN が 0 でなければ）この歩は無い *)
LateOk(r) ==
  /\inflight[r]
  /\~late[r]
  /\st[r] = FAIL
  /\why[r] = OTHERR
  /\endBy[r] = PATROL
  /\issueN[r] + comN[r] = 0
  /\AddIssue(r)
  /\late' = [late EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, busyAt, ghost, noteN, inflight>>

(* 立った課題に失敗の文を 1 回書く *)
LateNoteOk(r) ==
  /\late[r]
  /\noteN[r] = 0
  /\noteN' = [noteN EXCEPT ![r] = 1]
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost, late, inflight>>

LateStep(r) == ExpireSlow(r) \/LateOk(r) \/LateNoteOk(r)
NextQ == (Next /\UNCHANGED NewVars) \/(\E r \in Msgs : LateStep(r))
NextQCore == (NextCore /\UNCHANGED NewVars) \/(\E r \in Msgs : LateStep(r))
(* 公平性: 課題に失敗の文を書く歩が有効になったら、いつかは実行される。作成が戻る歩 LateOk と ExpireSlow には置かない（戻ること自体は保証しない） *)
FairQ == \A r \in Msgs : WF_varsQ(LateNoteOk(r))
SpecQ == InitQ /\[][NextQ]_varsQ /\Fair /\FairQ
SpecQCore == InitQ /\[][NextQCore]_varsQ /\Fair /\FairQ

(* 性質: 作成が後から戻った依頼は、失敗のまま・作業を頼まない（cloud.md:130-132・:433） *)
LateStaysFailed == \A m \in Msgs : late[m] => ((st[m] = FAIL) /\(ask[m] = 0))
(* 性質: 立った課題（続きの依頼ならコメント）は記録に残る（cloud.md:130・:433）。後から戻った依頼の課題かコメントは 1 件 *)
LateRecorded == \A m \in Msgs : late[m] => (issueN[m] + comN[m] = 1)
(* 性質: 失敗の文を課題に書くのは、後から作成が戻った依頼だけで、1 回だけ（cloud.md:133） *)
LateNoteOnce == \A m \in Msgs : (noteN[m] <= 1) /\((noteN[m] >= 1) => late[m])
(* 性質（時相・下限）: 後から作成が戻った依頼の課題には、いつかは失敗の文が書かれる（cloud.md:133・:433） *)
LateNoteWritten == \A m \in Msgs : late[m] ~> (noteN[m] = 1)

(* 壊し方 *)
LateOkAsk(r) ==
  /\inflight[r] /\~late[r] /\st[r] = FAIL /\why[r] = OTHERR /\endBy[r] = PATROL /\issueN[r] + comN[r] = 0
  /\AddIssue(r)
  /\late' = [late EXCEPT ![r] = TRUE]
  /\ask' = [ask EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<st, run, evt, cm, renoted, lost, strays, fake, oth, halted, waited, why, dup, busyAt, ghost, noteN, inflight>>
LateOkNoRec(r) ==
  /\inflight[r] /\~late[r] /\st[r] = FAIL /\why[r] = OTHERR /\endBy[r] = PATROL /\issueN[r] + comN[r] = 0
  /\late' = [late EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost, noteN, inflight>>
LateOkWake(r) ==
  /\inflight[r] /\~late[r] /\st[r] = FAIL /\why[r] = OTHERR /\endBy[r] = PATROL /\issueN[r] + comN[r] = 0
  /\AddIssue(r)
  /\late' = [late EXCEPT ![r] = TRUE]
  /\st' = [st EXCEPT ![r] = WROTE]
  /\UNCHANGED <<gh, ask, halted, waited, why, dup, busyAt, ghost, noteN, inflight>>
LateOkReply(r) ==
  /\inflight[r] /\~late[r] /\st[r] = FAIL /\why[r] = OTHERR /\endBy[r] = PATROL /\issueN[r] + comN[r] = 0
  /\AddIssue(r)
  /\late' = [late EXCEPT ![r] = TRUE]
  /\endN' = [endN EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<st, run, evt, cm, renoted, lost, strays, fake, oth, ask, halted, waited, why, dup, busyAt, endBy, hit, cmSeen, noteN, inflight>>
LateOkDbl(r) ==
  /\inflight[r] /\~late[r] /\st[r] = FAIL /\why[r] = OTHERR /\endBy[r] = PATROL
  /\AddIssue(r)
  /\late' = [late EXCEPT ![r] = TRUE]
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, busyAt, ghost, noteN, inflight>>
LateNoteTwice(r) ==
  /\late[r]
  /\noteN[r] < 2
  /\noteN' = [noteN EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, issueN, comN, busyAt, ghost, late, inflight>>
(* 壊し方: 立った課題に失敗の文を書かない（cloud.md:133 を壊す）。LateNoteWritten が破れるはず *)
LateNoteNone(r) == FALSE

(* 到達の確かめ: 作成が戻って、失敗の文を書いた。見回りが失敗にしたのに、作成が先に戻って課題が立っていた（作成が戻る前の歩が無い）形も見る *)
NoLateNote == ~(\E m \in Msgs : noteN[m] = 1)
NoSlowFail == ~(\E m \in Msgs : inflight[m] /\(endBy[m] = PATROL) /\(issueN[m] + comN[m] = 1) /\(~late[m]))
====
