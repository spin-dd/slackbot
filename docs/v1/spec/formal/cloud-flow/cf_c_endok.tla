---- MODULE cf_c_endok ----
(* 陽性対照: 成功の知らせの時点で結果のコメントがあるのに、結果を返さず失敗にする（cloud.md:337 を壊す）。ResultReturned だけを検査する *)
EXTENDS cfs
EndStOkFail(k, c) == CASE k = KOK -> FAIL
                       [] k = KCANCEL -> CUT
                       [] OTHER -> FAIL
====
