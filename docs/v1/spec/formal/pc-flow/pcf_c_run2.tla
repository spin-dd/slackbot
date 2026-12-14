---- MODULE pcf_c_run2 ----
(* 陽性対照: 同じ依頼の対応中への進みが 2 回起きたとき、2 回目でも Claude Code を起動する（F2-7・request.md:314 を壊す）。RunOnce だけを検査する *)
EXTENDS pcf
====
