---- MODULE cfq_c_link ----
(* 陽性対照: 見回りが失敗にした後に、課題を立てる前の段が戻ったとき、課題を立てる（cloud.md:134 の「課題を立てない」を壊す）。NoIssueAfterFail が破れるはず *)
EXTENDS cfq_ok
LinkLate(r) ==
  /\st[r] = FAIL
  /\endBy[r] = PATROL
  /\~inflight[r]
  /\issueN[r] + comN[r] = 0
  /\AddIssue(r)
  /\UNCHANGED <<st, gh, ask, halted, waited, why, dup, busyAt, ghost, late, noteN, inflight>>
NextL == NextQCore \/(\E r \in Msgs : LinkLate(r))
SpecL == InitQ /\[][NextL]_varsQ /\Fair
====
