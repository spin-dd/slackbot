---- MODULE dt_c_unused ----
(* 陽性対照: 13 行目の条件がどの入力にも当たらない形にする（使われない行が出るはず）。NoUnused だけを検査する。 *)
EXTENDS dt
HitsX(x) == {k \in Rows : (k # 13) /\M(k, x)}
====
