---- MODULE pcf_c_type ----
(* 陽性対照: 止まるときに、受け付けたの依頼を決めた状態の外の状態に書き換える（request.md:35-36 の依頼の状態の一覧を壊す）。TypeOK だけを検査する *)
EXTENDS pcf
StopGone(s) == CASE s = ACC -> "gone" [] s \in { WROTE, RUN } -> CUT [] OTHER -> s
====
