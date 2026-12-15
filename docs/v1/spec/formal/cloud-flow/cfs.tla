---- MODULE cfs ----
(* 構成を分ける: 3 件の依頼では、知らせの送り直しとやり直し・喪失・無関係な実行の知らせを外した NextCore で調べ
   （Slack の再送は入れる）、それらを入れた Next（cf の Spec）は 2 件の依頼（m1 と続きの依頼 m2）で調べる。
   到達の確かめの目標もここに置く。 *)
EXTENDS cf
SetM12 == { M1, M2 }
SetM14 == { M1, M4 }
CoreStep(r) == Deliver(r) \/Redeliver(r) \/Write(r) \/Start(r) \/BeginRun(r) \/PostC(r) \/EndRun(r)
               \/HandleEnd(r) \/Expire(r) \/Patrol(r) \/Fake(r) \/Oth(r)
NextCore == Quiet \/(\E r \in Msgs : CoreStep(r))
SpecCore == Init /\[][NextCore]_vars /\Fair

(* 到達の確かめ（どれも「この状態には届かない」と書き、TLC が違反を出せば届く） *)
(* G4-2: 作業中の依頼があるあいだに届いた続きの依頼が断られる *)
NoRefActive == ~(\E m \in Msgs : st[m] = REF)
(* G4-13: 先に届いた続きの依頼が受け付けた・課題に書いたにいるあいだに届いた続きの依頼が断られる *)
NoRefPend == ~(\E m, w \in Msgs : (st[m] = REF) /\(st[w] \in { ACC, WROTE }) /\(w # M1))
(* G4-16・G5-2・G2-1: 断られた後、前の依頼が失敗か打ち切りで終わり、次の続きの依頼が作業中に進む *)
NoAfterRef == ~((st[M2] = REF) /\(st[M1] \in { FAIL, CUT }) /\(st[M3] = WORK))
(* G3-1: 結果を返す *)
NoDone == ~(\E m \in Msgs : st[m] = DONE)
(* G5-1: 打ち切る *)
NoCut == ~(\E m \in Msgs : st[m] = CUT)
(* G1-18・G1-24・G2-9・G2-1: 見回りが待つ時間を過ぎた依頼を失敗にする *)
NoPatrolFail == ~(\E m \in Msgs : (st[m] = FAIL) /\waited[m])
(* G2-6・G5-3: 終わりの状態の依頼に知らせが届いて読み捨てられる *)
NoLateNotice == ~(\E m \in Msgs : (st[m] \in Ends) /\(evt[m] # NONE))
(* G4-4: 別の課題の依頼が並んで作業中になる *)
NoPar == ~((st[M1] = WORK) /\(st[M4] = WORK))
(* G1-32: 断った続きの依頼の送り直しが届き、前の依頼が終わった後も、断ったままである *)
NoRefDup == ~((st[M2] = REF) /\dup[M2] /\(st[M1] \in { DONE, CUT, FAIL }))
(* G3-4・G5-4: 知らせで依頼を終わらせ、スレッドへ終わりの返信を 1 回書いた *)
NoEndReply == ~(\E m \in Msgs : endN[m] = 1)
(* G1-18・G2-1: 見回りが依頼を失敗にした（PatrolOnTime が見る歩） *)
NoPatrolEnd == ~(\E m \in Msgs : endBy[m] = PATROL)
(* G1-17・G4-11: 課題か続きの依頼のコメントを作れずに失敗した発言の再送が受け付け直される歩（TerminalStable の例外の歩）。時相の性質で書く *)
NoReacceptStep == [][~(\E m \in Msgs : (st[m] = FAIL) /\(why[m] = ISSUE) /\(st'[m] \in { ACC, REF }))]_vars
(* G2-6（cloud.md:261）: 見回りが待つ時間を過ぎた依頼を失敗にした後に届いた終わりの知らせを、受付が受けて読み捨てる歩（失われたのではなく、受けた歩）。時相の性質で書く *)
NoPatrolLateStep == [][~(\E m \in Msgs : (endBy[m] = PATROL) /\(evt[m] # NONE) /\(evt'[m] = NONE) /\(lost' = lost))]_vars
(* scope.md:78: 待つ時間を過ぎた後・見回りの前に届いた成功の知らせで、結果を返した（この順がモデルに含まれる） *)
NoWaitDone == ~(\E m \in Msgs : (st[m] = DONE) /\waited[m])
(* G3-19（cloud.md:66-68・Q-S-067）: 第三者の印の付いたコメントがあるのに、作業の結果のコメントを返した（作業のコメントが第三者のコメントより後に付いた） *)
NoFakeDone == ~(\E m \in Msgs : fake[m] /\(st[m] = DONE))
(* G3-19・G3-7（cloud.md:66-68・Q-S-067）: 第三者の印の付いたコメントだけがあり、作業の結果のコメントが無いまま成功の知らせを受けて、失敗した *)
NoFakeFail == ~(\E m \in Msgs : fake[m] /\(endBy[m] = KOK) /\(~cmSeen[m]) /\(st[m] = FAIL))
(* G3-21（cloud.md:66-68・Q-D-102）: 同じ課題の別の依頼の印のコメントがあるのに、その依頼自身の印の付いた結果のコメントを返した（別の依頼の印のコメントが後から付いた） *)
NoOthDone == ~(\E m \in Msgs : oth[m] /\(st[m] = DONE))
(* G3-21・G3-7（cloud.md:66-68・Q-D-102）: 同じ課題の別の依頼の印のコメントだけがあり、その依頼自身の結果のコメントが無いまま成功の知らせを受けて、失敗した *)
NoOthFail == ~(\E m \in Msgs : oth[m] /\(endBy[m] = KOK) /\(~cmSeen[m]) /\(st[m] = FAIL))
====
