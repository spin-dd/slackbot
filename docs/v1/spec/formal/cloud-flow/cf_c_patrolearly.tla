---- MODULE cf_c_patrolearly ----
(* 陽性対照: 待つ時間を過ぎる前にも、見回りが動いている依頼を失敗にする（cloud.md:55-56・G2 の境界の細部を壊す）。PatrolOnTime だけを検査する *)
EXTENDS cfs
====
