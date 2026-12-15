---- MODULE cf_c_nores ----
(* 陽性対照: 成功の知らせの時点で結果のコメントが無いのに、失敗でなく打ち切ったにする（cloud.md:238 を壊す）。NoResultFails だけを検査する *)
EXTENDS cfs
EndStNoResCut(k, c) == CASE k = KOK -> (IF c THEN DONE ELSE CUT)
                         [] k = KCANCEL -> CUT
                         [] OTHER -> FAIL
====
