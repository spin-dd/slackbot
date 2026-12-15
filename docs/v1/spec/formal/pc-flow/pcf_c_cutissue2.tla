---- MODULE pcf_c_cutissue2 ----
(* 陽性対照: 起動し直したとき、打ち切った依頼の課題にも「打ち切った」を書き直す（request.md:72・F5-25・F5-27 を壊す）。CutIssueOnce だけを検査する *)
EXTENDS pcf
====
