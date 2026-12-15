---- MODULE pcf_c_cutissueowed ----
(* 陽性対照: 止まるときに課題へ書けなかった依頼に、次の起動で「打ち切った」を書こうとしない（request.md:71・F7-6・F7-7 を壊す）。CutIssueOwed だけを検査する *)
EXTENDS pcf
====
