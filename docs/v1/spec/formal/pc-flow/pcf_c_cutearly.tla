---- MODULE pcf_c_cutearly ----
(* 陽性対照: 時間の上限を過ぎる前にも、対応中の依頼を打ち切る（F5「測る値」request.md:611・:617 を壊す）。CutOnTime だけを検査する *)
EXTENDS pcf
====
