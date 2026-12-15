---- MODULE pcf_iss ----
(* 本体: 課題の側の「打ち切った」の成否をスレッドと別に選ぶ構成（IssueIndep <- IssueIndepOn）。依頼は m1（c1）と m4（c2）の 2 件（local）。
   課題の側の性質 CutIssueOnce・CutIssueOwed を、スレッドの側と成否が別の実行で検査する。ほかの性質も同じ構成で検査する *)
EXTENDS pcf
====
