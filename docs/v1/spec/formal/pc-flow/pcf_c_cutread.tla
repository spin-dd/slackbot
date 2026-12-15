---- MODULE pcf_c_cutread ----
(* 陽性対照: GitHub を読めても、上限までに付いた結果のコメントがあっても、上限を過ぎたら打ち切る（F5「測る値」request.md:616・F5-11・F5-13 を壊す）。ResultNotCut だけを検査する *)
EXTENDS pcf
====
