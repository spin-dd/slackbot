---- MODULE pcr_c_xcheck ----
(* 陽性対照（OneThreadPerIssue）: 課題が別のスレッドに紐づいているかを見ない。同じ課題に 2 本のスレッドが紐づくはず。 *)
EXTENDS pc_report
====
