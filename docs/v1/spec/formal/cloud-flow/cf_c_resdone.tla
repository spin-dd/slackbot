---- MODULE cf_c_resdone ----
(* 陽性対照: 成功の知らせの時点で結果のコメントが無いのに、結果を返す（結果を返すのは結果のコメントがあるときだけ、を壊す。cloud.md:340）。ResultReturned だけを検査する *)
EXTENDS cfs
EndStAlwaysDone(k, c) == CASE k = KOK -> DONE
                           [] k = KCANCEL -> CUT
                           [] OTHER -> FAIL
====
