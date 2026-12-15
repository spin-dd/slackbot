---- MODULE cf_c_cutother ----
(* 陽性対照: 取り消しでも時間切れでもない（成功でも取り消しでもない）知らせで終わった作業の依頼を、打ち切ったにする（打ち切ったで終わるのは取り消し・時間切れの知らせのときだけ、の逆向き。cloud.md:517 を壊す）。
   取り消し・時間切れの知らせは打ち切ったのままで、順向きは破れない。EndRight だけを検査する *)
EXTENDS cfs
EndStBad(k, c) == CASE k = KOK -> (IF c THEN DONE ELSE FAIL)
                    [] k = KCANCEL -> CUT
                    [] OTHER -> CUT
====
