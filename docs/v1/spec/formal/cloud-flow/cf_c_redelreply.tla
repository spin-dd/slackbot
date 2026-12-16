---- MODULE cf_c_redelreply ----
(* 陽性対照: Slack が送り直した同じ発言（終わりの状態の依頼）に、スレッドへ終わりの返信をもう 1 回書く（cloud.md:125 の「2 回目からの同じ発言には、スレッドにも課題にも何も書かない」を壊す）。
   ReplyOnce が破れるはず（endN はスレッドへの終わりの返信の回数なので、再送が返信を足せば 2 になる）。 *)
EXTENDS cfs
RedeliverReply(r) ==
  /\st[r] # NONE
  /\~dup[r]
  /\dup' = [dup EXCEPT ![r] = TRUE]
  /\IF ReacceptNeeds(r) \/((~RefRemember) /\(st[r] = REF)) THEN Reaccept(r) ELSE DropDup(r)
  /\endN' = [endN EXCEPT ![r] = IF st[r] \in { DONE, CUT, FAIL } THEN @ + 1 ELSE @]
  /\UNCHANGED <<gh, ask, halted, waited, endBy, hit, cmSeen>>
====
