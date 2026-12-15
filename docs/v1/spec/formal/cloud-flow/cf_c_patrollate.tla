---- MODULE cf_c_patrollate ----
(* 陽性対照: 見回りが待つ時間を過ぎた依頼を失敗にした後に届いた終わりの知らせで、状態を変える（結果のコメントがあれば結果を返したことにする。終わりの状態の依頼には何もしない。cloud.md:261・G2-6 を壊す）。
   終わりの状態への知らせを一般に受ける形（cf_c_terminal）ではなく、見回りが失敗にした依頼だけに限る。TerminalStable だけを検査する *)
EXTENDS cfs
HandleEndPatrolLate(r) ==
  /\evt[r] # NONE
  /\evt' = [evt EXCEPT ![r] = NONE]
  /\IF (st[r] = WORK) \/((st[r] = FAIL) /\(endBy[r] = PATROL))
    THEN /\st' = [st EXCEPT ![r] = EndSt(evt[r], Seen(r))]
         /\endBy' = [endBy EXCEPT ![r] = evt[r]]
         /\cmSeen' = [cmSeen EXCEPT ![r] = cm[r]]
         /\endN' = [endN EXCEPT ![r] = @ + 1]
         /\why' = [why EXCEPT ![r] = IF EndSt(evt[r], Seen(r)) = FAIL THEN OTHERR ELSE why[r]]
    ELSE UNCHANGED <<st, endBy, cmSeen, endN, why>>
  /\UNCHANGED <<run, cm, renoted, lost, strays, fake, oth, ask, halted, waited, dup, issueN, comN, busyAt, hit>>
====
