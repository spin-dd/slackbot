---- MODULE cf_c_bad ----
(* 陽性対照: 成功でも取り消しでも時間切れでもなく終わった作業を、失敗でなく打ち切ったにする（cloud.md:232 を壊す）。BadFails だけを検査する *)
EXTENDS cfs
EndStBad(k, c) == CASE k = KOK -> (IF c THEN DONE ELSE FAIL)
                    [] k = KCANCEL -> CUT
                    [] OTHER -> CUT
====
