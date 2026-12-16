---- MODULE cfq_ok ----
(* Q-D-107・G1-40（cloud.md:134）: 見回りが失敗にした後に、課題を立てる前の段（発言へのリンクの取得など）が戻っても、課題を立てない。
   課題の作成の呼び出しが出ていない依頼（inflight が偽）で、課題もコメントも立っていないものは、その後も立たない。 *)
EXTENDS cfq
NoIssueAfterFail == [][\A m \in Msgs : ((st[m] = FAIL) /\(endBy[m] = PATROL) /\(~inflight[m]) /\(issueN[m] + comN[m] = 0)) => (issueN'[m] + comN'[m] = 0)]_varsQ
(* 到達の確かめ: 見回りが、作成の呼び出しの出ていない依頼を失敗にした *)
NoHaltFail == ~(\E m \in Msgs : (endBy[m] = PATROL) /\(~inflight[m]) /\(issueN[m] + comN[m] = 0))
====
